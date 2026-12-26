#!/usr/bin/env node
import { readdir, readFile } from "node:fs/promises";
import { isBuiltin } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
const root=fileURLToPath(new URL("../",import.meta.url));
const source=/\.[cm]?[tj]sx?$/;
const test=/\.(test|spec)\.[cm]?[tj]sx?$/;
const forbiddenComment=/eslint-disable|@ts-(ignore|expect-error|nocheck)|type:\s*ignore|nolint|@SuppressWarnings/;
const compiler = {
  moduleResolution:ts.ModuleResolutionKind.Bundler,
  module:ts.ModuleKind.ESNext,
  allowJs:true,
  jsx:ts.JsxEmit.ReactJSX,
};
const nativeSource="android/app/src";

export function inspect(file, text) {
  const errors=[];
  if(file.endsWith(".kt") || file.endsWith(".kts")) {
    if (/@(?:file:)?(?:kotlin\.)?Suppress(?:Lint|Warnings)?\b|\/\/\s*noinspection/.test(text)) errors.push("no-suppressions");
    if (file.includes("/main/") && file.includes("/domain/") && /import (?:android\.|androidx\.|okhttp3\.|java\.(?:io|net\.http)|com\.anonyview\.app\.(?:ui|data)\.)/.test(text))
      errors.push("boundary/native-domain");
    return errors;
  }
  const absolute=path.resolve(root,file);
  const ast=ts.createSourceFile(absolute,text,ts.ScriptTarget.Latest,true);
  const fail=(rule,node)=>errors.push(rule+" at "+(ast.getLineAndCharacterOfPosition(node.getStart()).line+1));
  const layer=file.split("/")[0];
  const isTest=test.test(file);
  function checkEdge(node,spec) {
    if(isTest) return;
    if(!spec || !ts.isStringLiteralLike(spec)) { fail("boundary/dynamic-import",node);return; }
    const name=spec.text;
    const resolved=ts.resolveModuleName(name,absolute,compiler,ts.sys).resolvedModule;
    const target=resolved?.resolvedFileName ?? (name.startsWith(".")?path.resolve(path.dirname(absolute),name):null);
    const inside=target && path.relative(root,target).split(path.sep)[0];
    if (target && test.test(target)) fail("boundary/test-import",node);
    if (layer==="domain" && !["domain","shared"].includes(inside)) fail("boundary/domain-isolation",node);
    if (layer==="shared" && inside!=="shared") fail("boundary/shared-isolation",node);
    if ((layer==="ui" && (isBuiltin(name) || (inside && !["ui","shared","node_modules"].includes(inside)))) ||
        (layer!=="ui" && inside==="ui")) fail("boundary/renderer-isolation",node);
  }
  function visit(node) {
    const comments=[...ts.getLeadingCommentRanges(text,node.pos)??[],...ts.getTrailingCommentRanges(text,node.end)??[]];
    if(comments.some(c=>forbiddenComment.test(text.slice(c.pos,c.end)))) fail("no-suppressions",node);
    if(node.kind===ts.SyntaxKind.AnyKeyword) fail("no-any",node);
    if(ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) {
      let inner=node.expression;
      while(ts.isParenthesizedExpression(inner)) inner=inner.expression;
      if((ts.isAsExpression(inner)||ts.isTypeAssertionExpression(inner)) && inner.type.kind===ts.SyntaxKind.UnknownKeyword)
        fail("no-double-cast",node);
    }
    if(ts.isImportDeclaration(node) || (ts.isExportDeclaration(node) && node.moduleSpecifier)) checkEdge(node,node.moduleSpecifier);
    if(ts.isExternalModuleReference(node)) checkEdge(node,node.expression);
    if(ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) checkEdge(node,node.argument.literal);
    if(!isTest && (ts.isNewExpression(node)||ts.isCallExpression(node))) {
      const callee=node.expression;
      const name=ts.isPropertyAccessExpression(callee) ? callee.name.text :
          ts.isElementAccessExpression(callee) && ts.isStringLiteralLike(callee.argumentExpression) ? callee.argumentExpression.text :
          ts.isIdentifier(callee)?callee.text:"";
      if(callee.kind===ts.SyntaxKind.ImportKeyword||name==="require") checkEdge(node,node.arguments?.[0]);
      if(["fetch","XMLHttpRequest"].includes(name) && !["ui/src/api.ts","infra/instagram.ts","infra/mediaProxy.ts"].includes(file))
        fail("no-raw-fetch",node);
      if(["setTimeout","setInterval","setImmediate"].includes(name) && file!=="infra/scheduler.ts") fail("no-timers",node);
      if(name==="timeout" && callee.getText().includes("AbortSignal") && layer!=="infra" && file!=="ui/src/api.ts") fail("no-timers",node);
      if(name==="eval"||name==="Function") fail("no-eval",node);
    }
    ts.forEachChild(node,visit);
  }
  visit(ast);
  return [...new Set(errors)];
}

async function check(dir) {
  let count=0;
  for(const f of await readdir(path.join(root,dir),{withFileTypes:true})) {
    const relative=dir+"/"+f.name;
    if(f.isDirectory()) count+=await check(relative);
    else if(source.test(relative)||/\.kts?$/.test(relative)) {
      for(const error of inspect(relative,await readFile(path.join(root,relative),"utf8"))) {
        console.error("FAIL",relative,error);
        count++;
      }
    }
  }
  return count;
}
if(process.argv[1]===fileURLToPath(import.meta.url)) {
  let count=0;
  for(const dir of ["domain","infra","server","shared","ui/src","tests",nativeSource]) count+=await check(dir);
  if(count) process.exitCode=1;
  else console.log("Boundary checks passed.");
}
