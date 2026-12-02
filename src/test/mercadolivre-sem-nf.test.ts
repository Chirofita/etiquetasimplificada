import { describe, expect, it } from 'vitest';
import * as ml from '@/lib/etiqueta/mercadolivre';

// Envio de transportadora (Jet/Imile) vem sem o campo "NF:"; a DANFE vem logo depois no arquivo.
const envioSemNf = (rastreio: string, nome: string) =>
  `^XA^MCY^CI28^LH5,15^FX Logo_Meli ^FS^FO120,120^A0N,24,24^FDEnvio: 486906^FS^FO262,117^A0N,27,27^FD33024^FS` +
  `^FO230,210^BY3,,0^BCN,160,N,N,N^FD>:${rastreio}^FS^FO30,860^A0N,33,33^FB440,2,-2,L^FH^FD${nome} (APELIDO123)^FS` +
  `^FO510,880^BY2,2,0^BQN,2,10^FDLA,{"id":"${rastreio}","t":"lm"}^FS^XZ`;

const danfe = (nf: string, nome: string) => {
  const chave = `2326120936813100010955003000${nf.padStart(6, '0')}1192976533`.slice(0, 44);
  return (
    `^XA^CI28^MCY^FO40,40^A0N,20,20^FD1 - Saida^FS^FO40,70^A0N,20,20^FH^FDN_c3_bamero  ${nf.slice(0, 3)},${nf.slice(3)}/Serie 3^FS` +
    `^FO440,40^A0N,30,30^FDChave de acesso^FS^FO135,190^BY2,,0^BCN,150,Y,N,N^FD>;${chave}^FS` +
    `^FO40,500^A0N,20,20^FDDESTINATARIO: ${nome}^FS^FO40,560^A0N,20,20^FDDANFE SIMPLIFICADO^FS^XZ`
  );
};

describe('Mercado Livre: envio sem o campo NF', () => {
  it('liga a DANFE que vem logo depois do envio', () => {
    const [pedido] = ml.lerArquivo(envioSemNf('48690633024', 'Estela Graciotto') + danfe('195997', 'Estela Graciotto'));
    expect(pedido.danfe).not.toBeNull();
    expect(pedido.dados.nf).toBe('195997');
    expect(pedido.dados.chave).toHaveLength(44);
  });

  it('aceita nome sem acento na DANFE', () => {
    const [pedido] = ml.lerArquivo(envioSemNf('48695118830', 'Ana Paula França da Silva') + danfe('195934', 'Ana Paula Franca Silva'));
    expect(pedido.dados.nf).toBe('195934');
  });

  it('não liga quando o primeiro nome do destinatário é outro', () => {
    expect(() => ml.lerArquivo(envioSemNf('48690633024', 'Estela Graciotto') + danfe('195997', 'Joel Araujo'))).toThrow(
      /sem etiqueta de envio correspondente \(NF 195997\)/,
    );
  });
});
