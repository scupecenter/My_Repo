/**
 * One factory for every storage connector client (packages 27/50/59):
 * the framework config + sealed-secret fields in, the native client out.
 * No client reads environment variables; every endpoint is pinned-https
 * (or explicit FTPS) inside the client itself.
 */
import { S3Client } from './s3-client';
import { parseS3Config, type GenericStorageConfig } from './storage-connector';
import {
  AzureBlobClient, GcsClient, WebDavClient, type StorageClient,
} from './storage-clients-50';
import { FtpClient } from './ftp-client';

type Json = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

export function buildStorageClient(
  config: GenericStorageConfig, secret: Record<string, string>,
): StorageClient {
  const c: Json = config.raw;
  switch (config.templateKey) {
    case 's3_storage': {
      const parsed = parseS3Config(c);
      if ('error' in parsed) throw new Error(parsed.error);
      return new S3Client(parsed.config, {
        accessKeyId: secret.access_key_id!, secretAccessKey: secret.secret_access_key!,
      });
    }
    case 'azure_blob':
      return new AzureBlobClient({
        account: str(c.account), container: str(c.container),
        endpoint: str(c.base_url).replace(/\/+$/, ''), prefix: config.prefix,
      }, { accountKey: secret.account_key! });
    case 'gcs_storage':
      return new GcsClient({
        bucket: str(c.bucket), project: str(c.project), prefix: config.prefix,
      }, { clientEmail: secret.client_email!, privateKey: secret.private_key! });
    case 'webdav_storage':
      return new WebDavClient({
        baseUrl: str(c.base_url), rootPath: str(c.root_path), prefix: config.prefix,
      }, { username: secret.username!, password: secret.password! });
    case 'ftp_storage':
      return new FtpClient({
        host: str(c.host),
        port: typeof c.port === 'number' ? c.port : 21,
        rootPath: str(c.root_path), prefix: config.prefix, secure: true,
      }, { username: secret.username!, password: secret.password! });
    default:
      throw new Error('Unknown storage template.');
  }
}
