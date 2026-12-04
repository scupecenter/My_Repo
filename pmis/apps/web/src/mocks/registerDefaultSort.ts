/** The mock of the setting registers.default_sort (contract 0.15.4071, SET-PROP-8): newest first until an admin saves "oldest". */
let oldest = false;
export const registerSortOldest = () => oldest;
export const setRegisterSortOldest = (v: boolean) => { oldest = v; };
