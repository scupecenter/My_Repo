/**
 * One owner (jscpd TOOLS4-FIND-20261215-02 wave 2): the report helpers live
 * once in the API module and the web re-exports them, instead of keeping a
 * second identical copy here. Pure functions only, no framework or I/O.
 */
export * from '../../../../packages/contracts/src/shared/report-template';
