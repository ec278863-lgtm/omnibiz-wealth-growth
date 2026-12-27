/** Plug an antivirus service in here later. Until then every file is 'not_scanned'. */
export interface FileScanner { scan(data: Buffer): Promise<'clean' | 'infected' | 'not_scanned'> }

let scanner: FileScanner = { scan: async () => 'not_scanned' };
export const getScanner = () => scanner;
export const setScanner = (next: FileScanner) => { scanner = next; };
