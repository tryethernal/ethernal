/**
 * @fileoverview Compiler process: loads one soljson build and runs one compilation, then is stopped by its parent.
 * Forked by lib/solcCompiler with an empty environment, so it must not require anything that reads configuration.
 * @module lib/solcCompileChild
 */
const setupMethods = require('solc/wrapper');

// Nobody is left to read the result if the parent goes away
process.on('disconnect', () => process.exit(0));

process.once('message', ({ compilerPath, input, imports }) => {
    try {
        const compiler = setupMethods(require(compilerPath));
        const missingImports = [];
        const output = compiler.compile(input, {
            import: (path) => {
                if (!imports[path]) {
                    missingImports.push(path);
                    return { content: null };
                }
                return imports[path];
            }
        });
        process.send({ output, missingImports });
    } catch (error) {
        process.send({ error: error.message });
    }
});
