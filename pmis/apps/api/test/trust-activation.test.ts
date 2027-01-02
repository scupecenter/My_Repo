import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  buildOcspRequest, buildTimestampRequest, parseCrl, parseOcspResponse, parsePemCertificates,
  parsePemCertificatesChecked, parseTimestampResponse, runTrustEngineSelfTest,
  verifyCadesAttached, verifyCadesSignature, verifyCertificateChain,
} from '../src/engines/document-esign';

/** Trust activation crypto (quota 3): real CA/leaf/CAdES/TSA/CRL fixtures. */
const CA = `-----BEGIN CERTIFICATE-----
MIIDBTCCAe2gAwIBAgIUWIjjEMbal8XibOs/yQI5QoEij8owDQYJKoZIhvcNAQEL
BQAwEjEQMA4GA1UEAwwHVGVzdCBDQTAeFw0yNjEyMTkwODE0MjFaFw0yNzEyMTkw
ODE0MjFaMBIxEDAOBgNVBAMMB1Rlc3QgQ0EwggEiMA0GCSqGSIb3DQEBAQUAA4IB
DwAwggEKAoIBAQDPrfj4bVZOgIgUAJ7+3oxeZV61yhzPaJRt1UAy2EveCrJPdrjK
L2zRUU5kIeN+s56r2DivpQzgt1LxTrAzKAgTVlJBG5B7KW85HlY8NPmvPJpvnikM
UVJAkCv9t64/JaJgFSEuIefnb5dJpVJHb3m4XutdIKwr4swdXu3NLSytTOGaaGYA
OiXQa07MqwkwyzkWjLbdKiZkH+0CkCWhuxE0md2FUAqB/tHIPysaA28qn7c7Uht1
WBzLeCujHHawgJkidWUR9HQ9OfwPY7IxOMQCsm6cF/hUha6tCRGDF+HkYR5J4IqH
VJwuEPjOvTZDZ1M4fiAzf6ISTuacctqMJbeBAgMBAAGjUzBRMB0GA1UdDgQWBBT4
C2oVzAyS1MAV7j/DaSFkStv9MTAfBgNVHSMEGDAWgBT4C2oVzAyS1MAV7j/DaSFk
Stv9MTAPBgNVHRMBAf8EBTADAQH/MA0GCSqGSIb3DQEBCwUAA4IBAQAI3xZK3C0C
Q65F+isPFhPgAcz1YvrrFsEuOEaiN2CWyUxW7RjSxBnl+6iT34uGMTJmNAj0nTDe
FdXi008DkchSKq1xTsK5D5aIcOT1zMeZZZ+4hYA/tgaeu/2pZY7wVsq6a9kWxiHV
/LvOAxbtzcID8YIe3Xh1WhAp325Do5Q2xF6OD+JpA+C2lKcE36tdUt2HPG3V8GZb
WcbOBc6XJod5DUTELK4GEth9SswifpU6Rf6/mNXzEd3BFqYuC1ckYaXS2oHcgBVO
pvfSwaa0VXKMJ51kzMooLlx4h49eyUv2fw0lSSc38mqhAH1JTy51noqcZGRop2VB
S9+A2VEJHgbk
-----END CERTIFICATE-----`;
const LEAF = `-----BEGIN CERTIFICATE-----
MIICqjCCAZICFBFVf8k3RWX9ewM3ll5dBCGIEaF9MA0GCSqGSIb3DQEBCwUAMBIx
EDAOBgNVBAMMB1Rlc3QgQ0EwHhcNMjYxMjE5MDgxNDIyWhcNMjcxMjE5MDgxNDIy
WjARMQ8wDQYDVQQDDAZTaWduZXIwggEiMA0GCSqGSIb3DQEBAQUAA4IBDwAwggEK
AoIBAQC/u9BMGOnll0yHjQ7poaJpX7E8ngRH63Pmz5iXyQTrERHaTzmAZME/DBix
JgP/ASSn8cQ70rLGdg9PNU8s8VADGYjOpS85kP2kMDUoWCi/ukhvL/4XlsJoo9In
4gt5OPYsXdnqVrQKE5KQeHqzdOb2hrhjUEpZSEj3lvCO/8xRK8tHFlHnAUm3TCGU
dQG5bEvA27J9kI/rPVW8v62VMEzCjqYeD8TsbZwr723R0jDICIvl8Hr0cmmpemXN
63kbhsTuzqHLvSsGieUID6XKPbvuY75IuTjv840A+SUFE5CgqcpYGidui3Jc5HKF
gL8OhzF/NxVEFuBPzV0hHwrEYtiXAgMBAAEwDQYJKoZIhvcNAQELBQADggEBAHXI
MJ4oJnOaxKq9nuYGWZ0m33bC4pUANaotkl25cKNSjVK/YFKYQJgl3njE1fyUml/8
C9Oi4NA5Bq1s1I401C8oi1zlJrPdMTGfqbFPjopvV5Y44v6MOFtSFOmU+bSvnKL/
BExQ9n2HZRIltof3dm1xKbuaWO5suffwvZiJb08vG+ULAbYXDGsr4mERXpXrr/5V
Q0aRt6jsTX4jzge9TgOCFPV4WQy7XhWFsV8hKrFLUMegDF6N4ZHcdXDQxtXF9Atq
m0UB+kxCTpAN0omYJJR9yYuBzsXsDDO/KkZheOHAl4KXTkEXJMna1TetBPQjMYqD
DslE25YOSKgZ6rmzjqA=
-----END CERTIFICATE-----`;
const CADES_B64 = 'MIIIKwYJKoZIhvcNAQcCoIIIHDCCCBgCAQExDTALBglghkgBZQMEAgEwCwYJKoZIhvcNAQcBoIIFtzCCAqowggGSAhQRVX/JN0Vl/XsDN5ZeXQQhiBGhfTANBgkqhkiG9w0BAQsFADASMRAwDgYDVQQDDAdUZXN0IENBMB4XDTI2MTIxOTA4MTQyMloXDTI3MTIxOTA4MTQyMlowETEPMA0GA1UEAwwGU2lnbmVyMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAv7vQTBjp5ZdMh40O6aGiaV+xPJ4ER+tz5s+Yl8kE6xER2k85gGTBPwwYsSYD/wEkp/HEO9KyxnYPTzVPLPFQAxmIzqUvOZD9pDA1KFgov7pIby/+F5bCaKPSJ+ILeTj2LF3Z6la0ChOSkHh6s3Tm9oa4Y1BKWUhI95bwjv/MUSvLRxZR5wFJt0whlHUBuWxLwNuyfZCP6z1VvL+tlTBMwo6mHg/E7G2cK+9t0dIwyAiL5fB69HJpqXplzet5G4bE7s6hy70rBonlCA+lyj277mO+SLk47/ONAPklBROQoKnKWBonbotyXORyhYC/DocxfzcVRBbgT81dIR8KxGLYlwIDAQABMA0GCSqGSIb3DQEBCwUAA4IBAQB1yDCeKCZzmsSqvZ7mBlmdJt92wuKVADWqLZJduXCjUo1Sv2BSmECYJd54xNX8lJpf/AvTouDQOQatbNSONNQvKItc5Saz3TExn6mxT46Kb1eWOOL+jDhbUhTplPm0r5yi/wRMUPZ9h2USJbaH93ZtcSm7mljubLn38L2YiW9PLxvlCwG2FwxrK+JhEV6V66/+VUNGkbeo7E1+I84HvU4DghT1eFkMu14VhbFfISqxS1DHoAxejeGR3HVw0MbVxfQLaptFAfpMQk6QDdKJmCSUfcmLgc7F7AwzvypGYXjhwJeCl05BFyTJ2tU3rQT0IzGKgw7JRNuWDkioGeq5s46gMIIDBTCCAe2gAwIBAgIUWIjjEMbal8XibOs/yQI5QoEij8owDQYJKoZIhvcNAQELBQAwEjEQMA4GA1UEAwwHVGVzdCBDQTAeFw0yNjEyMTkwODE0MjFaFw0yNzEyMTkwODE0MjFaMBIxEDAOBgNVBAMMB1Rlc3QgQ0EwggEiMA0GCSqGSIb3DQEBAQUAA4IBDwAwggEKAoIBAQDPrfj4bVZOgIgUAJ7+3oxeZV61yhzPaJRt1UAy2EveCrJPdrjKL2zRUU5kIeN+s56r2DivpQzgt1LxTrAzKAgTVlJBG5B7KW85HlY8NPmvPJpvnikMUVJAkCv9t64/JaJgFSEuIefnb5dJpVJHb3m4XutdIKwr4swdXu3NLSytTOGaaGYAOiXQa07MqwkwyzkWjLbdKiZkH+0CkCWhuxE0md2FUAqB/tHIPysaA28qn7c7Uht1WBzLeCujHHawgJkidWUR9HQ9OfwPY7IxOMQCsm6cF/hUha6tCRGDF+HkYR5J4IqHVJwuEPjOvTZDZ1M4fiAzf6ISTuacctqMJbeBAgMBAAGjUzBRMB0GA1UdDgQWBBT4C2oVzAyS1MAV7j/DaSFkStv9MTAfBgNVHSMEGDAWgBT4C2oVzAyS1MAV7j/DaSFkStv9MTAPBgNVHRMBAf8EBTADAQH/MA0GCSqGSIb3DQEBCwUAA4IBAQAI3xZK3C0CQ65F+isPFhPgAcz1YvrrFsEuOEaiN2CWyUxW7RjSxBnl+6iT34uGMTJmNAj0nTDeFdXi008DkchSKq1xTsK5D5aIcOT1zMeZZZ+4hYA/tgaeu/2pZY7wVsq6a9kWxiHV/LvOAxbtzcID8YIe3Xh1WhAp325Do5Q2xF6OD+JpA+C2lKcE36tdUt2HPG3V8GZbWcbOBc6XJod5DUTELK4GEth9SswifpU6Rf6/mNXzEd3BFqYuC1ckYaXS2oHcgBVOpvfSwaa0VXKMJ51kzMooLlx4h49eyUv2fw0lSSc38mqhAH1JTy51noqcZGRop2VBS9+A2VEJHgbkMYICOjCCAjYCAQEwKjASMRAwDgYDVQQDDAdUZXN0IENBAhQRVX/JN0Vl/XsDN5ZeXQQhiBGhfTALBglghkgBZQMEAgGggeQwGAYJKoZIhvcNAQkDMQsGCSqGSIb3DQEHATAcBgkqhkiG9w0BCQUxDxcNMjYxMjE5MDgxNDIyWjAvBgkqhkiG9w0BCQQxIgQgc6vL7Gi/WdIP0P2eYbM6Izp41aWkuwwpMc5eCbs9idAweQYJKoZIhvcNAQkPMWwwajALBglghkgBZQMEASowCwYJYIZIAWUDBAEWMAsGCWCGSAFlAwQBAjAKBggqhkiG9w0DBzAOBggqhkiG9w0DAgICAIAwDQYIKoZIhvcNAwICAUAwBwYFKw4DAgcwDQYIKoZIhvcNAwICASgwDQYJKoZIhvcNAQEBBQAEggEAQhqdmIr2jhbwJ9XkPcP1Y5e7/9KYQ38F2wBgM0eojEDXEupdPXf09n8Po6qcwThuMBT/rFqBEGzYvXpj6oQ8ljbWyV5h++YzYRnjdagJGDfXnx81mrGF9C/Vn3eoUtx3aPEI4wYbRoIRIS6uk4UfegqArTNpyztchvcWQzvl/tpEpM8pAVPCRhUWut0MI8TK019ywLXwriKYb8HRMHNZ2mxEgVQKGcr3AJFfwJn8v8B8vkRgXRdvULr/QwNVc68FK5HAuhtDG65oxkZu0e06PAiYENiW1reuuLukGDxtsqRAzd9Ly/mlKkEGfe1edWuo/whPmyUN5DVE09IRUlvwXw==';
const TSR_B64 = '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';
const CRL = `-----BEGIN X509 CRL-----
MIIBVzBBMA0GCSqGSIb3DQEBCwUAMBIxEDAOBgNVBAMMB1Rlc3QgQ0EXDTI2MTIx
OTA4MTQzMVoXDTI3MDExODA4MTQzMVowDQYJKoZIhvcNAQELBQADggEBAJPsezNW
CeiFCDwt4DZEZlArbN0IlbFXlgnZZ4N3veWD4Q10lM4OAkj1TnoAhU1LMEFdWO7H
d9pNcbz3K0khIJm4pI+m8uESLbeVgYdPB+18X1xQ8GtSnD4Q/phGatRdfnvL5sFO
85bSiwYOx9eXlEuiPQfPdobU+TK69H3rcTZ6d3dvoOQKm6gVg+UNIkMalrQcN68I
wLzwXUa22nGJM+6vtkzoO0G7ryXRdVWPQwlLKhxDn1qoU3IiLalfYjbd/l1qh8Zg
BZmYyQdpfeNXxgj/fxQ9fWzAd+WvFbntWIDxmElbGvn0r+LHqQmltvLjGJ/dRmbL
gzpFQ6kwTyAcJqA=
-----END X509 CRL-----`;

const CADES_ATTACHED_B64 = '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';

describe('trust activation crypto', () => {
  it('verifies the certificate chain to the configured anchor and refuses without one', () => {
    const roots = parsePemCertificates(CA);
    const leaf = parsePemCertificates(LEAF)[0]!;
    expect(verifyCertificateChain(leaf, [], roots, new Date('2026-12-20T00:00:00Z')).verified).toBe(true);
    expect(verifyCertificateChain(leaf, [], roots, new Date('2028-01-01T00:00:00Z')).verified).toBe(false);
    expect(verifyCertificateChain(leaf, [], []).verified).toBe(false);
  });
  it('verifies CAdES over the signed data and refuses tampered data', () => {
    const cms = Buffer.from(CADES_B64, 'base64');
    expect(verifyCadesSignature(Buffer.from('hello cades'), cms).verified).toBe(true);
    expect(verifyCadesSignature(Buffer.from('evil'), cms).verified).toBe(false);
    expect(verifyCadesSignature(Buffer.from('hello cades'), cms, { requireTimestamp: true }).verified).toBe(false);
  });
  it('binds an RFC 3161 token to its imprint and builds OCSP/TSA requests', () => {
    const hash = createHash('sha256').update('probe').digest();
    const verdict = parseTimestampResponse(Buffer.from(TSR_B64, 'base64'), hash);
    expect(verdict.verified).toBe(true);
    expect(verdict.policy).toBe('1.2.3.4.1');
    expect(parseTimestampResponse(Buffer.from(TSR_B64, 'base64'), createHash('sha256').update('x').digest()).verified).toBe(false);
    expect(buildTimestampRequest(hash, 7n)[0]).toBe(0x30);
    const roots = parsePemCertificates(CA);
    expect(buildOcspRequest(parsePemCertificates(LEAF)[0]!, roots[0]!)[0]).toBe(0x30);
  });
  it('refuses an unreadable PEM block instead of silently skipping it', () => {
    expect(parsePemCertificatesChecked(CA).invalidBlocks).toBe(0);
    const bad = parsePemCertificatesChecked(
      '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----');
    expect(bad.certificates).toHaveLength(0);
    expect(bad.invalidBlocks).toBe(1);
    expect(parsePemCertificatesChecked(`${CA}\njunk`).strayText).toBe(true);
    expect(parsePemCertificatesChecked(`${CA}\n${LEAF}`).certificates).toHaveLength(2);
  });
  it('runs the real PAdES/CAdES engine self-test (positive and tampered-negative)', () => {
    const selfTest = runTrustEngineSelfTest();
    expect(selfTest.pades.ok).toBe(true);
    expect(selfTest.cades.ok).toBe(true);
  });
  it('verifies attached CAdES and refuses a detached signature as attached', () => {
    expect(verifyCadesAttached(Buffer.from(CADES_ATTACHED_B64, 'base64')).verified).toBe(true);
    expect(verifyCadesAttached(Buffer.from(CADES_B64, 'base64')).verified).toBe(false);
  });
  it('reads the real OCSP certificate status (good / revoked / unknown)', () => {
    const len = (n: number) => (n < 0x80 ? Buffer.from([n]) : Buffer.from([0x81, n]));
    const tlv = (t: number, c: Buffer) => Buffer.concat([Buffer.from([t]), len(c.length), c]);
    const seq = (...parts: Buffer[]) => tlv(0x30, Buffer.concat(parts));
    const ocsp = (statusTag: number, statusContent: Buffer) => {
      const certId = seq(
        seq(tlv(0x06, Buffer.from([0x2b, 0x0e, 0x03, 0x02, 0x1a])), Buffer.from([5, 0])),
        tlv(0x04, Buffer.alloc(20)), tlv(0x04, Buffer.alloc(20)), tlv(0x02, Buffer.from([1])));
      const single = seq(certId, tlv(statusTag, statusContent),
        tlv(0x18, Buffer.from('20261219000000Z')));
      const tbs = seq(tlv(0xa1, Buffer.from('responder')),
        tlv(0x18, Buffer.from('20261219000000Z')), seq(single));
      const basic = seq(tbs,
        seq(tlv(0x06, Buffer.from([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b])),
          Buffer.from([5, 0])),
        tlv(0x03, Buffer.concat([Buffer.from([0]), Buffer.alloc(8)])));
      const rb = seq(tlv(0x06, Buffer.from([0x2b, 0x06, 0x01, 0x05, 0x05, 0x07, 0x30, 0x01, 0x01])),
        tlv(0x04, basic));
      return seq(tlv(0x0a, Buffer.from([0])), tlv(0xa0, rb));
    };
    expect(parseOcspResponse(ocsp(0x80, Buffer.alloc(0)))).toMatchObject({ ok: true, status: 'good' });
    expect(parseOcspResponse(ocsp(0xa1, seq(tlv(0x18, Buffer.from('20261219000000Z'))))))
      .toMatchObject({ ok: false, status: 'revoked' });
    expect(parseOcspResponse(ocsp(0xa2, Buffer.alloc(0)))).toMatchObject({ ok: false, status: 'unknown' });
  });
  it('accepts only a signed OCSP answer bound to the leaf and issuer; a forged good is refused', () => {
    const ocspCa = parsePemCertificates(`-----BEGIN CERTIFICATE-----
MIIDDzCCAfegAwIBAgIUDhNYocedZG955c+b5FJhkKsBWfEwDQYJKoZIhvcNAQEL
BQAwFzEVMBMGA1UEAwwMT0NTUCBUZXN0IENBMB4XDTI2MTIxOTE2MzIxN1oXDTM2
MTIxNjE2MzIxN1owFzEVMBMGA1UEAwwMT0NTUCBUZXN0IENBMIIBIjANBgkqhkiG
9w0BAQEFAAOCAQ8AMIIBCgKCAQEAtmS3CjEL8IrLrsCxnc6pJrNdKEOYj7Rgs3WA
5VBdFo+F2x9X9TWN62eVcW+F+r/AbLW4JgzOdk4qfAbqu/eN7TTOALi8NbRHLvel
qvusMrtO5Ss0gnZwP3HIHfcxHYE8NSaNX4LJbf6ZblpnkWMOLt45L73MXaabgI2r
C4Qb5rTJh8cRbxdJDa0ziXNvrLe7jKTNU1Y+t13fteJjPMjy7weuPXm3QuE/SKN1
rzRZzn/7CYk2y9ybrL7yZVtax3lHglPmV0PMnIrjtDqCnR0Vn35tjtiBHrqqDfvA
UyK9RCXlKClx8gK/LyAxyHPGaWx5B9u5mwyimICU9x4hgPonlQIDAQABo1MwUTAd
BgNVHQ4EFgQU86Mg9FE/kIZbCuEhSYLPoTUYOVUwHwYDVR0jBBgwFoAU86Mg9FE/
kIZbCuEhSYLPoTUYOVUwDwYDVR0TAQH/BAUwAwEB/zANBgkqhkiG9w0BAQsFAAOC
AQEAbpRh6MoWO27OobB76OGlczBMHqPDditzjflvO0H9EewFaqIAq4kak7dnmNfS
TpZ6cbcc3+f9ZRxFXSsr9WLgwLsYuvPZoSUMAN4/LNK8+3VxgCEjdUqVVrwDBsTH
2Ia6mds0jAO1oSn1GtnpjyMLvL5huaBAtnn5+3z4OMsbRdOxCv7Ihj4KuQGIxFta
dUvVsMAzzeEYheelqQTGADEWJKpJ+bh+piEcdG2qdAT+YKp40iGmLLdbs9Txsd7x
afWZloARHhlfJQkO55m9+hYMQTEGn+/h8HbIKZnX4frQi2mS6wZKBQiTs594XY7E
4EPn2sGYp7qlWBNp073y/lr78g==
-----END CERTIFICATE-----`)[0]!;
    const ocspLeaf = parsePemCertificates(`-----BEGIN CERTIFICATE-----
MIICoDCCAYgCAhABMA0GCSqGSIb3DQEBCwUAMBcxFTATBgNVBAMMDE9DU1AgVGVz
dCBDQTAeFw0yNjEyMTkxNjMyMjJaFw0zNjEyMTYxNjMyMjJaMBQxEjAQBgNVBAMM
CU9DU1AgTGVhZjCCASIwDQYJKoZIhvcNAQEBBQADggEPADCCAQoCggEBAJZjcXRc
2Y/n7jO8SV0raRZs26euWgzHdI2U2fPzzlddTOxmvun9MjYSvjssPcL4jqppE6nY
u1b7Yb6ePtxURYXHu1xN6tPE3Nu0oPSi+/ovY3ZGy/Vdyn5NkX5VbkAHCc5hyw8s
SPLcBfBXkl8ntZpjKa86YaXXmmp7qlA7g9Np/a+tlO4lf2TnXTVI8ctYxksO0UKM
q7fGfQr/h7s1bo3zkL/GYjkU+r++6n44TOWD+Rqyko6hL7U9KQSPhpbQpVW5lFQe
JDeOA8vdVQf9/ydijOVCTp98FpfiuKxCihA54zHje8chBntKA2SXSD6DHMwg8QCt
fp0Vmu3MR5kEzrcCAwEAATANBgkqhkiG9w0BAQsFAAOCAQEAkhhsfOG3FJ2m3j6O
VUCIjnrIYQK2hotK2sSvOhj4gZWWk6GD1HkvRRKAayL+dzjTpSshH866hKSTTf0/
UZ+987M3MXwsfV6ds/RQ2xAwNARh6NDOPu/OGUXIMvwKZg+jBmjDgiFU5n4C16fK
crtSMN41Yf+nYCvCSpllq54R3H1LsXX+kPl1e1Tbp6NXWgAczCpIQGUzcy8K+Vwr
v9655OJzcYdAdul2WMnyhspqbxNQ7luaJxoWBx9fJ1TeBpCgzsL/Fyki/npfAfib
dI6Fh3ervyQhYJJGANCOGACJFGqKIN1SH4ANs9uG/5gU7JTVOxk6upyynQ8NO5Bn
Iy82hQ==
-----END CERTIFICATE-----`)[0]!;
    const signed = Buffer.from('MIIFCAoBAKCCBQEwggT9BgkrBgEFBQcwAQEEggTuMIIE6jCBuKEZMBcxFTATBgNVBAMMDE9DU1AgVGVzdCBDQRgPMjAyNjEyMTkxNjMyMjNaMGUwYzA7MAkGBSsOAwIaBQAEFKp+ks0HqcWPpQAzDat9ugquQINfBBTzoyD0UT+QhlsK4SFJgs+hNRg5VQICEAGAABgPMjAyNjEyMTkxNjMyMjNaoBEYDzIwMzYxMjE2MTYzMjIzWqEjMCEwHwYJKwYBBQUHMAECBBIEEE2AcjyiO8vlxBGjtz5ZYzMwDQYJKoZIhvcNAQELBQADggEBAKaRd1JIAqtB8R1lzzFXWaoDX333vvcdTB4424GnuvdwcaiFArYxU92aNGHm/t+F2bFnzTiil/Qu1IHqvPo1i8CZaOrfUUCx+0Bf+YkYx0WoxwJjVV6pzrXrX4RXEIMBDtsmGLGUM+UgprDuWVb+J56xDM2dPuau3P6HBkg2P9xjvPPZtB4NGhgG0onQDwtpz1uBskGE/WLuPintKkRBWSRHsb8OFFFIylTcmLy5i6GnDrd6X5M3yHEg+nks5P8I4wiiB72sk2Y+Z27i7DMyDOqsPT1lPNYeW/jAqh76JrlT+Qn0+Rw+0me28f09bEVL28DdFI2OEtGWu4XUPx2FV6qgggMXMIIDEzCCAw8wggH3oAMCAQICFA4TWKHHnWRveeXPm+RSYZCrAVnxMA0GCSqGSIb3DQEBCwUAMBcxFTATBgNVBAMMDE9DU1AgVGVzdCBDQTAeFw0yNjEyMTkxNjMyMTdaFw0zNjEyMTYxNjMyMTdaMBcxFTATBgNVBAMMDE9DU1AgVGVzdCBDQTCCASIwDQYJKoZIhvcNAQEBBQADggEPADCCAQoCggEBALZktwoxC/CKy67AsZ3OqSazXShDmI+0YLN1gOVQXRaPhdsfV/U1jetnlXFvhfq/wGy1uCYMznZOKnwG6rv3je00zgC4vDW0Ry73par7rDK7TuUrNIJ2cD9xyB33MR2BPDUmjV+CyW3+mW5aZ5FjDi7eOS+9zF2mm4CNqwuEG+a0yYfHEW8XSQ2tM4lzb6y3u4ykzVNWPrdd37XiYzzI8u8Hrj15t0LhP0ijda80Wc5/+wmJNsvcm6y+8mVbWsd5R4JT5ldDzJyK47Q6gp0dFZ9+bY7YgR66qg37wFMivUQl5SgpcfICvy8gMchzxmlseQfbuZsMopiAlPceIYD6J5UCAwEAAaNTMFEwHQYDVR0OBBYEFPOjIPRRP5CGWwrhIUmCz6E1GDlVMB8GA1UdIwQYMBaAFPOjIPRRP5CGWwrhIUmCz6E1GDlVMA8GA1UdEwEB/wQFMAMBAf8wDQYJKoZIhvcNAQELBQADggEBAG6UYejKFjtuzqGwe+jhpXMwTB6jw3Yrc435bztB/RHsBWqiAKuJGpO3Z5jX0k6WenG3HN/n/WUcRV0rK/Vi4MC7GLrz2aElDADePyzSvPt1cYAhI3VKlVa8AwbEx9iGupnbNIwDtaEp9RrZ6Y8jC7y+YbmgQLZ5+ft8+DjLG0XTsQr+yIY+CrkBiMRbWnVL1bDAM83hGIXnpakExgAxFiSqSfm4fqYhHHRtqnQE/mCqeNIhpiy3W7PU8bHe8Wn1mZaAER4ZXyUJDueZvfoWDEExBp/v4fB2yCmZ1+H60ItpkusGSgUIk7OfeF2OxOBD59rBmKe6pVgTadO98v5a+/I=', 'base64');
    expect(parseOcspResponse(signed, { leaf: ocspLeaf, issuer: ocspCa }))
      .toMatchObject({ ok: true, status: 'good' });
    const forged = Buffer.from(signed);
    forged[120] = (forged[120] ?? 0) ^ 1;
    expect(parseOcspResponse(forged, { leaf: ocspLeaf, issuer: ocspCa }).ok).toBe(false);
    expect(parseOcspResponse(signed, { leaf: ocspCa, issuer: ocspCa }).ok).toBe(false);
  });
  it('refuses a timestamp token whose TSA signature was tampered with', () => {
    const hash = createHash('sha256').update('probe').digest();
    const tampered = Buffer.from(TSR_B64, 'base64');
    tampered[tampered.length - 10] = (tampered[tampered.length - 10] ?? 0) ^ 1;
    expect(parseTimestampResponse(tampered, hash).verified).toBe(false);
  });
  it('verifies the CRL signature against the configured CA', () => {
    const verdict = parseCrl(Buffer.from(CRL), parsePemCertificates(CA)[0]!);
    expect(verdict.ok).toBe(true);
    expect(verdict.revoked_serials).toEqual([]);
  });
});
