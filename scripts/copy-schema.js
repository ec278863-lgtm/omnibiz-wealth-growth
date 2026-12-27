// The compiler copies only code, so the database files are copied next to the built migration runner.
require('fs').cpSync('src/db/schema', 'dist/db/schema', { recursive: true });
