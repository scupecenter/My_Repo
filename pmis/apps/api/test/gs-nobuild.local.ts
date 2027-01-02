// Local only: reuse a database pre-built by pmbuild.local.mjs (bash window is too short for a full rebuild).
export default async function setup(): Promise<() => Promise<void>> {
  const appUrl = process.env.LOCAL_PREBUILT_APP_URL as string;
  const superUrl = process.env.LOCAL_PREBUILT_SUPER_URL as string;
  process.env.TEST_DATABASE_URL = appUrl;
  process.env.TEST_SUPER_URL = superUrl;
  process.env.TEST_DATABASE_URL_RCOLS = appUrl;
  process.env.TEST_SUPER_URL_RCOLS = superUrl;
  process.env.TEST_DATABASE_URL_TPLST = appUrl;
  process.env.TEST_SUPER_URL_TPLST = superUrl;
  process.env.TEST_DATABASE_URL_MFA = appUrl;
  process.env.TEST_SUPER_URL_MFA = superUrl;
  return async () => {};
}
