require('dotenv').config();
const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const Anthropic = require('@anthropic-ai/sdk');

const { ANTHROPIC_API_KEY, ALLOWED_ORIGIN, PORT = 3000 } = process.env;
if (!ANTHROPIC_API_KEY || !ALLOWED_ORIGIN) {
  console.error('Defina ANTHROPIC_API_KEY e ALLOWED_ORIGIN no .env');
  process.exit(1);
}

const MODEL = 'claude-haiku-5-5';
const MAX_TOKENS = 1500;     // teto de saída por chamada (controle de custo)
const MAX_MSGS = 12;         // máx. de mensagens por requisição
const MAX_CHARS = 8000;      // máx. de caracteres por mensagem

const client = new Anthropic({ apiKey: ANTHROPIC_API_KEY });
const app = express();
app.set('trust proxy', 1); // necessário atrás de Render/Railway/Nginx p/ o limite por IP funcionar

// CORS: só o domínio do front-end
app.use(cors({ origin: ALLOWED_ORIGIN, methods: ['POST'] }));
app.use((req, res, next) => {
  const origin = req.get('Origin');
  if (origin && origin !== ALLOWED_ORIGIN) return res.status(403).json({ error: 'Origem não permitida.' });
  next();
});

// Rate limit: 10 requisições a cada 15 minutos por IP
app.use('/api/', rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Muitas requisições. Tente novamente mais tarde.' }
}));

app.use(express.json({ limit: '100kb' }));

function validar(body) {
  const msgs = body && body.messages;
  if (!Array.isArray(msgs) || msgs.length < 1 || msgs.length > MAX_MSGS) return null;
  const out = [];
  for (const m of msgs) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string') return null;
    const content = m.content.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
    if (!content || content.length > MAX_CHARS) return null;
    out.push({ role: m.role, content });
  }
  if (out[0].role !== 'user' || out[out.length - 1].role !== 'user') return null;
  return out;
}

app.post('/api/chat/completions', async (req, res) => {
  const messages = validar(req.body);
  if (!messages) return res.status(400).json({ error: 'Requisição inválida.' });
  try {
    // modelo e max_tokens são fixos no servidor: o cliente não controla custo
    const r = await client.messages.create({ model: MODEL, max_tokens: MAX_TOKENS, messages });
    const text = r.content.filter(b => b.type === 'text').map(b => b.text).join('');
    // formato compatível com o que o front já espera
    res.json({ choices: [{ message: { role: 'assistant', content: text }, finish_reason: r.stop_reason === 'max_tokens' ? 'length' : 'stop' }] });
  } catch (err) {
    console.error('Falha na chamada à IA (status ' + (err && err.status) + ')'); // log interno, sem detalhes ao cliente
    res.status(502).json({ error: 'Serviço de IA indisponível. Tente novamente em instantes.' });
  }
});

// Qualquer outro erro: resposta genérica, sem stack trace
app.use((err, req, res, next) => {
  res.status(400).json({ error: 'Requisição inválida.' });
});

app.listen(PORT, () => console.log('Proxy rodando na porta ' + PORT));
