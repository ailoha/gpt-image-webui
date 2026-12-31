import { jobs } from '../server/jobs.mjs'
import { jobStore } from '../server/job-store.mjs'

export default { fetch: (request) => jobs(request, process.env, jobStore) }
