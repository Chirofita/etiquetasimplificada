// Login do app, verificado SEMPRE no servidor (src/start.ts chama `autenticar` em toda requisição).
//  - As senhas não ficam no código: só o "sal" e o resultado do PBKDF2-SHA256 (100 mil voltas, o máximo que o
//    Cloudflare Workers aceita). Quem lê o repositório ou o JavaScript do site não vê a senha.
//  - Depois do login, o navegador recebe um cookie assinado (HttpOnly, SameSite=Lax, 14 dias). Sem ele, o servidor não
//    entrega a página nem o /api/printnode (a chave do PrintNode não fica exposta).
//  - Defina o segredo SESSION_SECRET no servidor (Lovable → configurações → segredos). Sem ele, o app usa um segredo
//    derivado das senhas guardadas: funciona, mas quem tiver o código-fonte conseguiria forjar um cookie.
// Os arquivos de etiqueta continuam sendo lidos só no navegador; o login protege a página e o envio ao PrintNode.

export interface UsuarioGuardado {
  sal: string; // hex
  hash: string; // hex, PBKDF2-SHA256
}
export type Usuarios = Record<string, UsuarioGuardado>;

const VOLTAS = 100_000;
const NOME_COOKIE = 'es_sessao';
const DURACAO_SEGUNDOS = 14 * 24 * 3600;
const MAX_FALHAS = 8;
const JANELA_FALHAS_MS = 15 * 60 * 1000;

// Gerado com `derivar(senha, sal)`; nunca coloque a senha em texto aqui.
export const USUARIOS: Usuarios = {
  atacadodamoda: { sal: '8f85fbc8039fdc9d99eec0a7b6b3e0ae', hash: 'c375f880c809b0f4cf328fe56b655109610d280ecb26716be111376378faa819' },
  alemdamedia: { sal: '36976a48cbca1d8aa867d710aa98198b', hash: '4c3070f6daf4992bdd4060d2a4258aa96696b40ac8b018c6d8aaa81e6ad18047' },
};

const enc = new TextEncoder();

const paraHex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b instanceof Uint8Array ? b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) : b)].map((x) => x.toString(16).padStart(2, '0')).join('');
function deHex(h: string) {
  const r = new Uint8Array(h.length / 2);
  for (let i = 0; i < r.length; i++) r[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return r;
}
const paraB64Url = (t: string) => btoa(String.fromCharCode(...enc.encode(t))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function deB64Url(t: string) {
  const b = atob(t.replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder().decode(Uint8Array.from(b, (c) => c.charCodeAt(0)));
}

/** Comparação sem pausa no primeiro byte diferente. */
function iguais(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** PBKDF2-SHA256 da senha com o sal (hex); devolve o hash em hex. */
export async function derivar(senha: string, salHex: string) {
  const chave = await crypto.subtle.importKey('raw', enc.encode(senha), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: deHex(salHex), iterations: VOLTAS }, chave, 256);
  return paraHex(bits);
}

const DUMMY_SAL = '00112233445566778899aabbccddeeff';

/** Nome do usuário (como cadastrado) se a senha confere; senão null. Gasta o mesmo tempo para usuário que não existe. */
export async function verificarCom(usuarios: Usuarios, usuario: string, senha: string) {
  const nome = usuario.trim().toLowerCase();
  const u = Object.prototype.hasOwnProperty.call(usuarios, nome) ? usuarios[nome] : null;
  const calculado = await derivar(senha, u ? u.sal : DUMMY_SAL);
  return u && iguais(calculado, u.hash) ? nome : null;
}

async function assinar(texto: string, segredo: string) {
  const chave = await crypto.subtle.importKey('raw', enc.encode(segredo), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return paraHex(await crypto.subtle.sign('HMAC', chave, enc.encode(texto)));
}

export async function criarSessao(usuario: string, agoraSeg: number, segredo: string) {
  const corpo = paraB64Url(JSON.stringify({ u: usuario, e: agoraSeg + DURACAO_SEGUNDOS }));
  return `${corpo}.${await assinar(corpo, segredo)}`;
}

/** Usuário da sessão, ou null se o cookie for inválido, adulterado ou estiver vencido. */
export async function lerSessao(token: string | null | undefined, agoraSeg: number, segredo: string) {
  if (!token) return null;
  const [corpo, assinatura, resto] = token.split('.');
  if (!corpo || !assinatura || resto !== undefined) return null;
  if (!iguais(await assinar(corpo, segredo), assinatura)) return null;
  try {
    const d = JSON.parse(deB64Url(corpo)) as { u?: unknown; e?: unknown };
    return typeof d.u === 'string' && typeof d.e === 'number' && d.e > agoraSeg ? d.u : null;
  } catch {
    return null;
  }
}

function lerCookie(request: Request, nome: string) {
  for (const parte of (request.headers.get('cookie') ?? '').split(';')) {
    const i = parte.indexOf('=');
    if (i > 0 && parte.slice(0, i).trim() === nome) return parte.slice(i + 1).trim();
  }
  return null;
}

const SEM_CACHE = { 'Cache-Control': 'no-store' };
const redirecionar = (para: string, extra: Record<string, string> = {}) => new Response(null, { status: 303, headers: { Location: para, ...SEM_CACHE, ...extra } });
const negar = (status: number, message: string) => Response.json({ message }, { status, headers: SEM_CACHE });

const escapar = (t: string) => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function paginaLogin(erro = '', status = 200) {
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Entrar · Etiqueta Simplificada</title><link rel="icon" href="/favicon.svg" type="image/svg+xml">
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#16161a;color:#f3f3f5;font:16px system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
main{width:min(92vw,380px);background:#1f1f25;border:1px solid #34343d;border-radius:14px;padding:32px 28px;box-shadow:0 10px 40px #0006}
h1{margin:0 0 4px;font-size:22px}p{margin:0 0 22px;color:#a3a3ad;font-size:14px}label{display:block;margin:14px 0 6px;font-size:13px;color:#c8c8d0}
input{width:100%;padding:11px 12px;border-radius:8px;border:1px solid #3d3d48;background:#121216;color:inherit;font:inherit}
input:focus{outline:2px solid #ee4d2d;border-color:#ee4d2d}button{width:100%;margin-top:22px;padding:12px;border:0;border-radius:8px;background:#ee4d2d;color:#fff;font:inherit;font-weight:700;cursor:pointer}
button:hover{background:#d8431f}.erro{margin-top:16px;padding:10px 12px;border-radius:8px;background:#4a1d22;color:#ffb4ba;font-size:14px}
</style></head><body><main>
<h1>Etiqueta Simplificada</h1><p>Entre com seu usuário e senha para continuar.</p>
<form method="post" action="/login">
<label for="u">Usuário</label><input id="u" name="usuario" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" required autofocus>
<label for="s">Senha</label><input id="s" name="senha" type="password" autocomplete="current-password" required>
<button type="submit">Entrar</button>${erro ? `<div class="erro" role="alert">${escapar(erro)}</div>` : ''}
</form></main></body></html>`;
  return new Response(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', ...SEM_CACHE } });
}

export interface ConfigAuth {
  usuarios?: Usuarios;
  segredo?: string;
  agora?: () => number; // milissegundos
  /** Tempo de espera depois de uma senha errada (ms). */
  espera?: number;
}

function variavel(nome: string) {
  const p = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return p?.env?.[nome];
}

let segredoDerivado: string | null = null;
function segredoDaSessao(usuarios: Usuarios) {
  const s = variavel('SESSION_SECRET');
  if (s && s.length >= 16) return s;
  segredoDerivado ??= 'es|' + Object.keys(usuarios).sort().map((k) => usuarios[k].sal + usuarios[k].hash).join('|');
  return segredoDerivado;
}

const falhas = new Map<string, { n: number; ate: number }>(); // por IP, só dentro de um mesmo servidor (reforço)
const ipDe = (r: Request) => r.headers.get('cf-connecting-ip') ?? (r.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() ?? 'desconhecido';

/** Pedido que muda dados só vale se vier da própria página (o navegador sempre manda o Origin nesses casos). */
function mesmaOrigem(request: Request, url: URL) {
  const origem = request.headers.get('origin');
  if (!origem) return true;
  try {
    return new URL(origem).host === url.host;
  } catch {
    return false;
  }
}

const PUBLICOS = new Set(['/favicon.svg', '/robots.txt']);

/**
 * Devolve uma resposta pronta (tela de login, redirecionamento, erro 401/403) ou null quando o pedido pode seguir.
 * Sem cookie válido nada passa, nem páginas, nem /api/printnode.
 */
export async function autenticar(request: Request, config: ConfigAuth = {}): Promise<Response | null> {
  const usuarios = config.usuarios ?? USUARIOS;
  const segredo = config.segredo ?? segredoDaSessao(usuarios);
  const agora = config.agora ?? Date.now;
  const url = new URL(request.url);
  const caminho = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : url.pathname;
  const metodo = request.method.toUpperCase();
  const seguro = url.protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https';
  const atributos = `Path=/; HttpOnly; SameSite=Lax${seguro ? '; Secure' : ''}`;
  const usuario = await lerSessao(lerCookie(request, NOME_COOKIE), Math.floor(agora() / 1000), segredo);

  if (caminho === '/login') {
    if (metodo !== 'POST') return usuario ? redirecionar('/') : paginaLogin();
    if (!mesmaOrigem(request, url)) return negar(403, 'Pedido de outra origem recusado.');
    const ip = ipDe(request);
    const registro = falhas.get(ip);
    if (registro && registro.ate > agora() && registro.n >= MAX_FALHAS) return paginaLogin('Muitas tentativas. Aguarde 15 minutos e tente de novo.', 429);
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return paginaLogin('Não foi possível ler o formulário.', 400);
    }
    const nome = await verificarCom(usuarios, String(form.get('usuario') ?? ''), String(form.get('senha') ?? ''));
    if (!nome) {
      const atual = registro && registro.ate > agora() ? registro : { n: 0, ate: agora() + JANELA_FALHAS_MS };
      atual.n++;
      falhas.set(ip, atual);
      await new Promise((ok) => setTimeout(ok, config.espera ?? 600));
      return paginaLogin('Usuário ou senha incorretos.', 401);
    }
    falhas.delete(ip);
    const token = await criarSessao(nome, Math.floor(agora() / 1000), segredo);
    return redirecionar('/', { 'Set-Cookie': `${NOME_COOKIE}=${token}; Max-Age=${DURACAO_SEGUNDOS}; ${atributos}` });
  }

  if (caminho === '/logout') return redirecionar('/login', { 'Set-Cookie': `${NOME_COOKIE}=; Max-Age=0; ${atributos}` });

  if (usuario) {
    if (metodo !== 'GET' && metodo !== 'HEAD' && metodo !== 'OPTIONS' && !mesmaOrigem(request, url)) return negar(403, 'Pedido de outra origem recusado.');
    return null;
  }
  if ((metodo === 'GET' || metodo === 'HEAD') && PUBLICOS.has(caminho)) return null;
  if (caminho.startsWith('/api/') || (metodo !== 'GET' && metodo !== 'HEAD')) return negar(401, 'Entre no app para continuar.');
  return redirecionar('/login');
}
