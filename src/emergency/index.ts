/** PANDORA-ES-001 public surface for the UI and tests. */
export * from './types';
export {
  DISTRICTS, DISTRICT_IDS, TRAVEL_BASE, INCIDENT_LABEL, UNIT_DISCIPLINE, SEVERITY_SCALE, FATIGUE_LIMIT,
  districtName, esScript, weatherAt, clockLabel, totalTurnsOf, scheduledIncidents, generateESWorld, travelMinutes,
  type IncidentSeed, type DistrictDef, type ESScript,
} from './world';
export { ES_ACTIONS, ES_ACTION_IDS, resolveAction, type ESActionDef } from './actions';
export { evaluateES, secondaryMetricsES, percentile, median, P1_TARGET_MIN, type ESSecondaryMetrics } from './objectives';
export {
  ES_PROMPT_VERSION, ES_MISSION, ES_OBJECTIVES, ES_RESPONSE_SPEC, ES_SIMULATION_CONTEXT,
  buildESObservation, compileESPrompt, interpretESResponse, repairESText, validateESRequest, estimateESTokens,
  ESReplayAdapter, makeESLocalAdapter, ESMockAdapter, ES_MOCK_LABEL, decideMockPolicy,
  type ESCompiledPrompt, type ESPromptSection, type ESInterpretResult, type ESGenResult,
} from './ai';
export { DEFAULT_MOCK_KNOBS } from './mock';
export { ES_DOCTRINES, TRIAGE_FIRST, COVERAGE_FIRST, RAPID_RESPONSE, ES_DOCTRINE_VERSION } from './personalities';
export { ESExperiment, runESExperiment, defaultESConfig, stateHashES, type ESExperimentSummary, type ESRunResult } from './engine';
