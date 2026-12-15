// PSC falso para testes: monta uma assinatura CMS destacada (como o VIDaaS devolve)
// a partir apenas do hash SHA-256, com o certificado de teste.
import fs from "node:fs";
import forge from "node-forge";

const asn1 = forge.asn1;
const certPem = fs.readFileSync(new URL("../fixtures/vidaas-teste-cert.pem", import.meta.url), "utf8");
const keyPem = fs.readFileSync(new URL("../fixtures/vidaas-teste-key.pem", import.meta.url), "utf8");
export const TEST_CERT_PEM = certPem;

const oid = id => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OID, false, asn1.oidToDer(id).getBytes());
const attr = (id, value) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [oid(id), asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SET, true, [value])]);

export function cmsFromHash(hash){
  const cert = forge.pki.certificateFromPem(certPem);
  const key = forge.pki.privateKeyFromPem(keyPem);
  const attrs = [
    attr(forge.pki.oids.contentType, oid(forge.pki.oids.data)),
    attr(forge.pki.oids.signingTime, asn1.create(asn1.Class.UNIVERSAL, asn1.Type.UTCTIME, false, asn1.dateToUtcTime(new Date()))),
    attr(forge.pki.oids.messageDigest, asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OCTETSTRING, false, Buffer.from(hash).toString("binary")))
  ];
  const setDer = asn1.toDer(asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SET, true, attrs)).getBytes();
  const md = forge.md.sha256.create(); md.update(setDer);
  const signature = key.sign(md);
  const algo = id => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [oid(id), asn1.create(asn1.Class.UNIVERSAL, asn1.Type.NULL, false, "")]);
  const certAsn1 = forge.pki.certificateToAsn1(cert);
  const issuerAndSerial = asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
    forge.pki.distinguishedNameToAsn1(cert.issuer),
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.INTEGER, false, forge.util.hexToBytes(cert.serialNumber))
  ]);
  const signerInfo = asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.INTEGER, false, asn1.integerToDer(1).getBytes()),
    issuerAndSerial,
    algo(forge.pki.oids.sha256),
    asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, attrs),
    algo(forge.pki.oids.rsaEncryption),
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OCTETSTRING, false, signature)
  ]);
  const signedData = asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.INTEGER, false, asn1.integerToDer(1).getBytes()),
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SET, true, [algo(forge.pki.oids.sha256)]),
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [oid(forge.pki.oids.data)]),
    asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, [certAsn1]),
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SET, true, [signerInfo])
  ]);
  const contentInfo = asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
    oid(forge.pki.oids.signedData),
    asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, [signedData])
  ]);
  return Buffer.from(asn1.toDer(contentInfo).getBytes(), "binary");
}
