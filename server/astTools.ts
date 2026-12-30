import { parse } from '@babel/parser';
import traverseModule, { type NodePath } from '@babel/traverse';
import generateModule from '@babel/generator';
import type * as t from '@babel/types';
import type {
  AstInspectionResult,
  AstRefactorAction,
  AstRefactorResult,
  AstSymbol,
} from '../shared/types.ts';

// Handle ESM/CJS default interop under tsx
const traverse = (
  typeof traverseModule === 'function'
    ? traverseModule
    : (traverseModule as unknown as { default: typeof traverseModule }).default
) as typeof traverseModule;

const generate = (
  typeof generateModule === 'function'
    ? generateModule
    : (generateModule as unknown as { default: typeof generateModule }).default
) as typeof generateModule;

function parseCode(code: string) {
  return parse(code, {
    sourceType: 'unambiguous',
    errorRecovery: false,
    plugins: [
      'typescript',
      'jsx',
      'decorators-legacy',
    ],
  });
}

export function inspectAst(code: string): AstInspectionResult {
  const lines = code.split('\n').length;
  const stats = {
    lines,
    functions: 0,
    classes: 0,
    imports: 0,
    exports: 0,
    jsxElements: 0,
    consoleLogs: 0,
    varDeclarations: 0,
    complexityEstimate: 1,
  };
  const symbols: AstSymbol[] = [];
  const suggestions: string[] = [];

  try {
    const ast = parseCode(code);

    traverse(ast, {
      ImportDeclaration(path: NodePath<t.ImportDeclaration>) {
        stats.imports++;
        symbols.push({
          name: path.node.source.value,
          kind: 'import',
          line: path.node.loc?.start.line ?? 0,
        });
      },
      ExportNamedDeclaration(path: NodePath<t.ExportNamedDeclaration>) {
        stats.exports++;
        const decl = path.node.declaration;
        if (decl && decl.type === 'FunctionDeclaration' && decl.id) {
          symbols.push({
            name: decl.id.name,
            kind: /^[A-Z]/.test(decl.id.name) ? 'component' : 'function',
            line: decl.loc?.start.line ?? 0,
            params: decl.params.length,
            exported: true,
            async: Boolean(decl.async),
          });
        }
      },
      ExportDefaultDeclaration() {
        stats.exports++;
      },
      FunctionDeclaration(path: NodePath<t.FunctionDeclaration>) {
        stats.functions++;
        const name = path.node.id?.name ?? '(anonymous)';
        if (path.parent.type !== 'ExportNamedDeclaration') {
          symbols.push({
            name,
            kind: /^[A-Z]/.test(name) ? 'component' : 'function',
            line: path.node.loc?.start.line ?? 0,
            params: path.node.params.length,
            async: Boolean(path.node.async),
          });
        }
      },
      ArrowFunctionExpression(path: NodePath<t.ArrowFunctionExpression>) {
        stats.functions++;
        if (path.parent.type === 'VariableDeclarator' && path.parent.id.type === 'Identifier') {
          const name = path.parent.id.name;
          symbols.push({
            name,
            kind: /^[A-Z]/.test(name) ? 'component' : 'function',
            line: path.node.loc?.start.line ?? 0,
            params: path.node.params.length,
            async: Boolean(path.node.async),
          });
        }
      },
      ClassDeclaration(path: NodePath<t.ClassDeclaration>) {
        stats.classes++;
        if (path.node.id) {
          symbols.push({
            name: path.node.id.name,
            kind: 'class',
            line: path.node.loc?.start.line ?? 0,
          });
        }
      },
      TSInterfaceDeclaration(path: NodePath<t.TSInterfaceDeclaration>) {
        symbols.push({
          name: path.node.id.name,
          kind: 'interface',
          line: path.node.loc?.start.line ?? 0,
        });
      },
      TSTypeAliasDeclaration(path: NodePath<t.TSTypeAliasDeclaration>) {
        symbols.push({
          name: path.node.id.name,
          kind: 'type',
          line: path.node.loc?.start.line ?? 0,
        });
      },
      VariableDeclaration(path: NodePath<t.VariableDeclaration>) {
        if (path.node.kind === 'var') {
          stats.varDeclarations++;
        }
      },
      CallExpression(path: NodePath<t.CallExpression>) {
        const callee = path.node.callee;
        if (
          callee.type === 'MemberExpression' &&
          callee.object.type === 'Identifier' &&
          callee.object.name === 'console' &&
          callee.property.type === 'Identifier' &&
          ['log', 'debug'].includes(callee.property.name)
        ) {
          stats.consoleLogs++;
        }
      },
      JSXOpeningElement() {
        stats.jsxElements++;
      },
      IfStatement() {
        stats.complexityEstimate++;
      },
      ConditionalExpression() {
        stats.complexityEstimate++;
      },
      ForStatement() {
        stats.complexityEstimate++;
      },
      WhileStatement() {
        stats.complexityEstimate++;
      },
      SwitchCase(path: NodePath<t.SwitchCase>) {
        if (path.node.test) stats.complexityEstimate++;
      },
      LogicalExpression(path: NodePath<t.LogicalExpression>) {
        if (path.node.operator === '&&' || path.node.operator === '||') {
          stats.complexityEstimate++;
        }
      },
    });

    if (stats.varDeclarations > 0) {
      suggestions.push(`Replace ${stats.varDeclarations} legacy \`var\` declaration(s) with \`const\` or \`let\`.`);
    }
    if (stats.consoleLogs > 0) {
      suggestions.push(`Remove ${stats.consoleLogs} leftover \`console.log\` / \`console.debug\` call(s) before shipping.`);
    }
    if (stats.complexityEstimate > 18) {
      suggestions.push('Consider decomposing nested branches into smaller helper functions.');
    }
    if (symbols.length === 0) {
      suggestions.push('No top-level declarations detected.');
    }

    return {
      valid: true,
      stats,
      symbols: symbols.slice(0, 120),
      suggestions,
    };
  } catch (err) {
    const e = err as { message?: string; loc?: { line?: number } };
    return {
      valid: false,
      error: e.message || 'Syntax error parsing code.',
      errorLine: e.loc?.line,
      stats,
      symbols,
      suggestions: ['Fix syntax errors to inspect symbols and apply AST refactors.'],
    };
  }
}

export function refactorAst(code: string, action: AstRefactorAction): AstRefactorResult {
  const summary: string[] = [];
  let changed = false;

  try {
    const ast = parseCode(code);

    if (action === 'var-to-const-let') {
      let count = 0;
      traverse(ast, {
        VariableDeclaration(path: NodePath<t.VariableDeclaration>) {
          if (path.node.kind !== 'var') return;
          let reassigned = false;
          for (const decl of path.node.declarations) {
            if (decl.id.type === 'Identifier') {
              const binding = path.scope.getBinding(decl.id.name);
              if (binding && binding.constantViolations.length > 0) {
                reassigned = true;
              }
            }
          }
          path.node.kind = reassigned ? 'let' : 'const';
          count++;
        },
      });
      if (count > 0) {
        changed = true;
        summary.push(`Modernized ${count} \`var\` declaration(s) to \`const\`/\`let\`.`);
      } else {
        summary.push('No legacy `var` declarations found.');
      }
    } else if (action === 'strip-console-logs') {
      let count = 0;
      traverse(ast, {
        CallExpression(path: NodePath<t.CallExpression>) {
          const callee = path.node.callee;
          if (
            callee.type === 'MemberExpression' &&
            callee.object.type === 'Identifier' &&
            callee.object.name === 'console' &&
            callee.property.type === 'Identifier' &&
            ['log', 'debug'].includes(callee.property.name)
          ) {
            if (path.parent.type === 'ExpressionStatement') {
              path.parentPath.remove();
              count++;
            }
          }
        },
      });
      if (count > 0) {
        changed = true;
        summary.push(`Removed ${count} \`console.log\` / \`console.debug\` statement(s).`);
      } else {
        summary.push('No removable `console.log` statements found.');
      }
    } else if (action === 'add-jsdoc') {
      let count = 0;
      traverse(ast, {
        FunctionDeclaration(path: NodePath<t.FunctionDeclaration>) {
          const target = path.parent.type === 'ExportNamedDeclaration' ? path.parentPath : path;
          const existingComments = target.node.leadingComments ?? [];
          const hasJsDoc = existingComments.some((c) => c.type === 'CommentBlock' && c.value.startsWith('*'));
          if (hasJsDoc) return;
          const name = path.node.id?.name ?? 'handler';
          const params = path.node.params
            .map((p) => {
              if (p.type === 'Identifier') return ` * @param ${p.name}`;
              return ' * @param param';
            })
            .join('\n');
          const comment = params ? `*\n * ${name}\n${params}\n ` : `*\n * ${name}\n `;
          target.addComment('leading', comment, false);
          count++;
        },
      });
      if (count > 0) {
        changed = true;
        summary.push(`Added JSDoc header(s) to ${count} function(s).`);
      } else {
        summary.push('All named functions already include JSDoc headers.');
      }
    } else if (action === 'arrow-functions') {
      let count = 0;
      traverse(ast, {
        FunctionDeclaration(path: NodePath<t.FunctionDeclaration>) {
          if (!path.node.id || path.parent.type !== 'Program') return;
          // Only convert non-generator declarations without `this`
          if (path.node.generator) return;
          let usesThis = false;
          path.traverse({
            ThisExpression() {
              usesThis = true;
            },
          });
          if (usesThis) return;
          const name = path.node.id.name;
          const replacement = {
            type: 'VariableDeclaration' as const,
            kind: 'const' as const,
            declarations: [
              {
                type: 'VariableDeclarator' as const,
                id: { type: 'Identifier' as const, name },
                init: {
                  type: 'ArrowFunctionExpression' as const,
                  params: path.node.params,
                  body: path.node.body,
                  async: Boolean(path.node.async),
                  expression: false,
                },
              },
            ],
          };
          path.replaceWith(replacement as never);
          count++;
        },
      });
      if (count > 0) {
        changed = true;
        summary.push(`Converted ${count} top-level function declaration(s) to arrow functions.`);
      } else {
        summary.push('No convertible top-level function declarations found.');
      }
    } else if (action === 'cleanup-unused') {
      let count = 0;
      traverse(ast, {
        VariableDeclarator(path: NodePath<t.VariableDeclarator>) {
          if (path.node.id.type !== 'Identifier') return;
          const binding = path.scope.getBinding(path.node.id.name);
          if (binding && !binding.referenced && binding.constantViolations.length === 0) {
            if (path.parent.type === 'VariableDeclaration' && path.parent.declarations.length === 1) {
              const grand = path.parentPath.parent;
              if (grand && grand.type !== 'ExportNamedDeclaration') {
                path.parentPath.remove();
                count++;
              }
            }
          }
        },
      });
      if (count > 0) {
        changed = true;
        summary.push(`Removed ${count} unused local variable declaration(s).`);
      } else {
        summary.push('No unused local variables detected.');
      }
    }

    if (!changed) {
      return { code, changed: false, summary };
    }

    const output = generate(ast, { retainLines: false, comments: true }, code);
    return {
      code: output.code,
      changed: true,
      summary,
    };
  } catch (err) {
    return {
      code,
      changed: false,
      summary: [],
      error: err instanceof Error ? err.message : 'Unable to refactor code.',
    };
  }
}
