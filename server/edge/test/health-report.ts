// The full `/health` report is for the bearer of the scheduler secret (`CRON_SECRET`); the public
// answer is only `{ status, version }`. Tests that read the report start Edge with `REPORT_ENV`.

export const REPORT_SECRET = 'health-report-secret-for-tests-0001'

export const REPORT_ENV = { CRON_SECRET: REPORT_SECRET }

export const REPORT_HEADERS = { authorization: `Bearer ${REPORT_SECRET}` }

/** The full health report of the Edge at `base`. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function healthReport(base: string, secret = REPORT_SECRET): Promise<any> {
  const response = await fetch(`${base}/health`, { headers: { authorization: `Bearer ${secret}` } })
  if (response.status !== 200) throw new Error(`/health answered ${response.status}`)
  return response.json()
}
