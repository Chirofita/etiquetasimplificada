import { describe, expect, test } from 'vitest';
import { USUARIOS, autenticar, criarSessao, derivar, lerSessao, verificarCom } from '../lib/auth';

const segredo = 'segredo-de-teste-0123456789';
const SENHA = process.env['SENHA_TESTE'] ?? '';
const base = 'https://app.exemplo.com';
const agora = () => 1_800_000_000_000;
const cfg = { segredo, agora, espera: 0 };

describe('sessão', () => {
  test('cookie válido, adulterado e vencido', async () => {
    const t = await criarSessao('atacadodamoda', 1000, segredo);
    expect(await lerSessao(t, 1001, segredo)).toBe('atacadodamoda');
    expect(await lerSessao(t, 1000 + 15 * 24 * 3600, segredo)).toBeNull();
    expect(await lerSessao(t, 1001, 'outro-segredo-qualquer-123')).toBeNull();
    const [c, a] = t.split('.');
    expect(await lerSessao(`${btoa('{"u":"x","e":9999999999}')}.${a}`, 1001, segredo)).toBeNull();
    expect(await lerSessao(`${c}.`, 1001, segredo)).toBeNull();
    expect(await lerSessao(null, 1001, segredo)).toBeNull();
  });
});

describe('senhas', () => {
  test('hash guardado não contém a senha e usuário inexistente falha', async () => {
    expect(JSON.stringify(USUARIOS)).not.toMatch(/xela/i);
    expect(await verificarCom(USUARIOS, 'ninguem', 'qualquer')).toBeNull();
    expect(await verificarCom(USUARIOS, 'constructor', 'qualquer')).toBeNull();
    expect(await verificarCom(USUARIOS, 'atacadodamoda', 'errada')).toBeNull();
  });
  test.runIf(!!SENHA)('senha correta confere, com maiúsculas no usuário', async () => {
    expect(await verificarCom(USUARIOS, 'AtacadoDaModa', SENHA)).toBe('atacadodamoda');
    expect(await verificarCom(USUARIOS, 'alemdamedia', SENHA)).toBe('alemdamedia');
  });
  test('derivar é determinístico', async () => {
    expect(await derivar('a', '00ff')).toBe(await derivar('a', '00ff'));
    expect(await derivar('a', '00ff')).not.toBe(await derivar('b', '00ff'));
  });
});

describe('porteiro', () => {
  async function comLogin() {
    const hash = await derivar('senha-de-teste', '00ff');
    return { ...cfg, usuarios: { fulano: { sal: '00ff', hash } } };
  }
  const post = (corpo: Record<string, string>, extra: Record<string, string> = {}) =>
    new Request(`${base}/login`, { method: 'POST', body: new URLSearchParams(corpo), headers: { origin: base, ...extra } });

  test('sem sessão: página vai para /login, API dá 401', async () => {
    const c = await comLogin();
    const r = await autenticar(new Request(`${base}/`), c);
    expect(r?.status).toBe(303);
    expect(r?.headers.get('location')).toBe('/login');
    expect((await autenticar(new Request(`${base}/api/printnode/printers`), c))?.status).toBe(401);
    expect((await autenticar(new Request(`${base}/api/printnode/printjobs`, { method: 'POST' }), c))?.status).toBe(401);
    expect((await autenticar(new Request(`${base}/login`), c))?.status).toBe(200);
  });
  test('senha errada 401; certa dá cookie HttpOnly Secure e libera', async () => {
    const c = await comLogin();
    expect((await autenticar(post({ usuario: 'fulano', senha: 'x' }), c))?.status).toBe(401);
    const ok = await autenticar(post({ usuario: 'Fulano', senha: 'senha-de-teste' }), c);
    expect(ok?.status).toBe(303);
    const cookie = ok!.headers.get('set-cookie')!;
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    const token = cookie.split(';')[0];
    expect(await autenticar(new Request(`${base}/`, { headers: { cookie: token } }), c)).toBeNull();
    expect(await autenticar(new Request(`${base}/api/printnode/printers`, { headers: { cookie: token } }), c)).toBeNull();
  });
  test('login de outra origem e POST de outra origem com sessão são recusados; sair apaga o cookie', async () => {
    const c = await comLogin();
    expect((await autenticar(post({ usuario: 'fulano', senha: 'senha-de-teste' }, { origin: 'https://mal.com' }), c))?.status).toBe(403);
    const token = (await autenticar(post({ usuario: 'fulano', senha: 'senha-de-teste' }), c))!.headers.get('set-cookie')!.split(';')[0];
    const r = await autenticar(new Request(`${base}/api/printnode/printjobs`, { method: 'POST', headers: { cookie: token, origin: 'https://mal.com' } }), c);
    expect(r?.status).toBe(403);
    expect((await autenticar(new Request(`${base}/logout`), c))?.headers.get('set-cookie')).toContain('Max-Age=0');
  });
  test('bloqueia depois de muitas senhas erradas', async () => {
    const c = await comLogin();
    let ultimo = 0;
    for (let i = 0; i < 10; i++) ultimo = (await autenticar(post({ usuario: 'fulano', senha: 'x' }, { 'cf-connecting-ip': '9.9.9.9' }), c))!.status;
    expect(ultimo).toBe(429);
  });
});
