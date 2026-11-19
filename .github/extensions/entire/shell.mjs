export const shellQuote = value => `'${value.replace(/'/g, "'\\''")}'`;
