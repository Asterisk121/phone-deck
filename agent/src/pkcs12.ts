import { createCipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import { bmpString, int, nul, oid, octets, seq, set, tlv } from './x509.ts';

/**
 * A minimal PKCS#12 (.p12/.pfx) writer so a client certificate and its key can be imported into
 * Android's credential store. It uses the classic, universally supported scheme (3-key 3DES with
 * the PKCS#12 key derivation and an HMAC-SHA1 MAC); newer schemes are not understood by older phones.
 * The file is only ever a short-lived transport container: delete it after importing.
 * Checked in the tests by loading it with OpenSSL and completing a real TLS handshake.
 */

const OID = {
  data: '1.2.840.113549.1.7.1',
  encryptedData: '1.2.840.113549.1.7.6',
  shroudedKeyBag: '1.2.840.113549.1.12.10.1.2',
  certBag: '1.2.840.113549.1.12.10.1.3',
  x509Certificate: '1.2.840.113549.1.9.22.1',
  friendlyName: '1.2.840.113549.1.9.20',
  localKeyId: '1.2.840.113549.1.9.21',
  pbe3des: '1.2.840.113549.1.12.1.3', // pbeWithSHAAnd3-KeyTripleDES-CBC
  sha1: '1.3.14.3.2.26',
};

const U = 20; // SHA-1 output size
const V = 64; // SHA-1 block size

/** RFC 7292 appendix B.2 key derivation. id: 1 = key, 2 = IV, 3 = MAC key. */
export function pkcs12Kdf(password: Buffer, salt: Buffer, iterations: number, id: number, n: number): Buffer {
  const repeat = (b: Buffer) => {
    if (b.length === 0) return Buffer.alloc(0);
    const out = Buffer.alloc(V * Math.ceil(b.length / V));
    for (let i = 0; i < out.length; i++) out[i] = b[i % b.length]!;
    return out;
  };
  const D = Buffer.alloc(V, id);
  const I = Buffer.concat([repeat(salt), repeat(password)]);
  const chunks: Buffer[] = [];
  for (let c = 0; c < Math.ceil(n / U); c++) {
    let A = createHash('sha1').update(Buffer.concat([D, I])).digest();
    for (let r = 1; r < iterations; r++) A = createHash('sha1').update(A).digest();
    chunks.push(A);
    const B = Buffer.alloc(V);
    for (let j = 0; j < V; j++) B[j] = A[j % U]!;
    for (let j = 0; j < I.length / V; j++) {
      let carry = 1;
      for (let k = V - 1; k >= 0; k--) {
        const sum = I[j * V + k]! + B[k]! + carry;
        I[j * V + k] = sum & 0xff;
        carry = sum >> 8;
      }
    }
  }
  return Buffer.concat(chunks).subarray(0, n);
}

const bmpPassword = (pw: string) => Buffer.concat([Buffer.from(pw, 'utf16le').swap16(), Buffer.from([0, 0])]);

function pbeEncrypt(plain: Buffer, pw: Buffer, salt: Buffer, iterations: number): Buffer {
  const key = pkcs12Kdf(pw, salt, iterations, 1, 24);
  const iv = pkcs12Kdf(pw, salt, iterations, 2, 8);
  const c = createCipheriv('des-ede3-cbc', key, iv);
  return Buffer.concat([c.update(plain), c.final()]);
}

const pbeParams = (salt: Buffer, iterations: number) => seq(octets(salt), int(iterations));
const pbeAlgorithm = (salt: Buffer, iterations: number) => seq(oid(OID.pbe3des), pbeParams(salt, iterations));
const attribute = (id: string, value: Buffer) => seq(oid(id), set(value));
const contentInfo = (type: string, content: Buffer) => seq(oid(type), tlv(0xa0, content));

export interface Pkcs12Input {
  /** PKCS#8 DER private key */
  privateKeyPkcs8: Buffer;
  /** the certificate for that key (DER) */
  certificate: Buffer;
  /** extra certificates, e.g. the CA (DER) */
  chain?: Buffer[];
  password: string;
  /** name shown in Android's certificate list */
  friendlyName: string;
  iterations?: number;
}

export function buildPkcs12(o: Pkcs12Input): Buffer {
  const iterations = o.iterations ?? 2048;
  const pw = bmpPassword(o.password);
  const localKeyId = createHash('sha1').update(o.certificate).digest(); // links the key to its certificate
  const friendly = attribute(OID.friendlyName, bmpString(o.friendlyName));
  const keyAttrs = set(friendly, attribute(OID.localKeyId, octets(localKeyId)));

  // 1) the private key, encrypted
  const keySalt = randomBytes(8);
  const shrouded = seq(pbeAlgorithm(keySalt, iterations), octets(pbeEncrypt(o.privateKeyPkcs8, pw, keySalt, iterations)));
  const keyBag = seq(oid(OID.shroudedKeyBag), tlv(0xa0, shrouded), keyAttrs);
  const keyContent = contentInfo(OID.data, octets(seq(keyBag)));

  // 2) the certificates, encrypted
  const certBag = (der: Buffer, attrs?: Buffer) =>
    seq(oid(OID.certBag), tlv(0xa0, seq(oid(OID.x509Certificate), tlv(0xa0, octets(der)))), ...(attrs ? [attrs] : []));
  const bags = [certBag(o.certificate, keyAttrs), ...(o.chain ?? []).map((c) => certBag(c))];
  const certSalt = randomBytes(8);
  const encryptedCerts = pbeEncrypt(seq(...bags), pw, certSalt, iterations);
  const certContent = contentInfo(
    OID.encryptedData,
    seq(int(0), seq(oid(OID.data), pbeAlgorithm(certSalt, iterations), tlv(0x80, encryptedCerts))),
  );

  // 3) the MAC over the whole authenticated safe
  const authSafe = seq(keyContent, certContent);
  const macSalt = randomBytes(8);
  const macKey = pkcs12Kdf(pw, macSalt, iterations, 3, 20);
  const digest = createHmac('sha1', macKey).update(authSafe).digest();
  const macData = seq(seq(seq(oid(OID.sha1), nul()), octets(digest)), octets(macSalt), int(iterations));

  return seq(int(3), contentInfo(OID.data, octets(authSafe)), macData);
}
