/**
 * Driver factory (packages 50 + 59): one place turns a parsed framework
 * configuration + sealed credential into the native client for its driver,
 * so the framework Test Connection, the admin operations, the document
 * store and data-reset all speak to the same client contract.
 */
import { AzureBlobClient } from './azure-blob-client';
import { FtpClient } from './ftp-client';
import { GcsClient } from './gcs-client';
import { S3Client } from './s3-client';
import { SftpClient } from './sftp-client';
import { WebDavClient } from './webdav-client';
import type {
  AnyStorageConfig, AnyStorageCredential, AzureCredential, FtpCredential,
  GcsCredential, S3Credential, SftpCredential, WebDavCredential,
} from './storage-connector';
import type { StorageClient } from './storage-driver';

export function buildStorageClient(
  config: AnyStorageConfig, credential: AnyStorageCredential,
): StorageClient {
  switch (config.driver) {
    case 's3':
      return new S3Client(config.s3, credential as S3Credential);
    case 'azure':
      return new AzureBlobClient(config, credential as AzureCredential);
    case 'gcs':
      return new GcsClient(config, credential as GcsCredential);
    case 'webdav':
      return new WebDavClient(config, credential as WebDavCredential);
    case 'ftp':
      return new FtpClient(config, credential as FtpCredential);
    case 'sftp':
      return new SftpClient(config, credential as SftpCredential);
  }
}
