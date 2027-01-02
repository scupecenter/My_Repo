/**
 * Process gates (PROCESS_ROLE / JOBS_ENABLED / NODE_ENV): infrastructure
 * facts about this process, parsed once by loadConfig (the one environment
 * reader) and installed here at bootstrap (app.factory), the same pattern as
 * host-allowlist. Background loops read this state instead of the
 * environment. Until bootstrap installs the gates, background work stays
 * off: a loop must never start in a process whose role is unknown.
 */
export interface ProcessGates {
  nodeEnv: 'development' | 'test' | 'production';
  processRole: 'api' | 'worker' | 'all';
  jobsEnabled: boolean;
}

let gates: ProcessGates = { nodeEnv: 'test', processRole: 'api', jobsEnabled: false };

export function configureProcessGates(config: {
  nodeEnv: ProcessGates['nodeEnv'];
  processRole?: ProcessGates['processRole'];
  jobsEnabled: boolean;
}): void {
  gates = {
    nodeEnv: config.nodeEnv,
    processRole: config.processRole ?? 'all',
    jobsEnabled: config.jobsEnabled,
  };
}

export function processGates(): ProcessGates {
  return gates;
}

/** The gates every background loop obeys: api role = HTTP only, jobs off or test = no loops. */
export function backgroundJobsAllowed(): boolean {
  return gates.processRole !== 'api' && gates.jobsEnabled && gates.nodeEnv !== 'test';
}
