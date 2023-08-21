"use strict";
/*!-----------------------------------------------------------------------------
 * Copyright (c) Microsoft Corporation. All rights reserved.
 * Version: 0.40.0(83b3cf23ca80c94cccca7c5b3e48351b220f8e35)
 * Released under the MIT license
 * https://github.com/microsoft/monaco-editor/blob/main/LICENSE.txt
 *-----------------------------------------------------------------------------*/
define("vs/basic-languages/ejs/ejs", ["require"], (require) => {
    var moduleExports = (() => {
        var __create = Object.create;
        var __defProp = Object.defineProperty;
        var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
        var __getOwnPropNames = Object.getOwnPropertyNames;
        var __getProtoOf = Object.getPrototypeOf;
        var __hasOwnProp = Object.prototype.hasOwnProperty;
        var __require = /* @__PURE__ */ ((x) => typeof require !== "undefined" ? require : typeof Proxy !== "undefined" ? new Proxy(x, {
            get: (a, b) => (typeof require !== "undefined" ? require : a)[b]
        }) : x)(function (x) {
            if (typeof require !== "undefined")
                return require.apply(this, arguments);
            throw new Error('Dynamic require of "' + x + '" is not supported');
        });
        var __commonJS = (cb, mod) => function __require2() {
            return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
        };
        var __export = (target, all) => {
            for (var name in all)
                __defProp(target, name, { get: all[name], enumerable: true });
        };
        var __copyProps = (to, from, except, desc) => {
            if (from && typeof from === "object" || typeof from === "function") {
                for (let key of __getOwnPropNames(from))
                    if (!__hasOwnProp.call(to, key) && key !== except)
                        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
            }
            return to;
        };
        var __reExport = (target, mod, secondTarget) => (__copyProps(target, mod, "default"), secondTarget && __copyProps(secondTarget, mod, "default"));
        var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target, mod));
        var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

        // src/fillers/monaco-editor-core-amd.ts
        var require_monaco_editor_core_amd = __commonJS({
            "src/fillers/monaco-editor-core-amd.ts"(exports, module) {
                var api = __toESM(__require("vs/editor/editor.api"));
                module.exports = api;
            }
        });

        // src/basic-languages/ejs/ejs.ts
        var ejs_exports = {};
        __export(ejs_exports, {
            conf: () => conf,
            language: () => language
        });
        // src/fillers/monaco-editor-core.ts
        var monaco_editor_core_exports = {};
        __reExport(monaco_editor_core_exports, __toESM(require_monaco_editor_core_amd()));
        var conf = {
            wordPattern: /(-?\d*\.\d\w*)|([^\`\~\!\@\$\^\&\*\(\)\-\=\+\[\{\]\}\\\|\;\:\'\"\,\.\<\>\/\s]+)/g,
            brackets: [
                ["<%=", "%>"],
                ["<%", "%>"],
                ["{", "}"],
                ["(", ")"]
            ],
            autoClosingPairs: [
                { open: "<%", close: "%>" },
                { open: "<%=", close: "%>" },
                { open: "{", close: "}" },
                { open: "[", close: "]" },
                { open: "(", close: ")" },
                { open: '"', close: '"' },
                { open: "'", close: "'" }
            ],
            surroundingPairs: [
                { open: "<%", close: "%>" },
                { open: "<%=", close: "%>" },
                { open: '"', close: '"' },
                { open: "'", close: "'" },
            ]
        };
        var language = {
            defaultToken: "",
            tokenPostfix: "",
            tokenizer: {
                root: [
                    [/<%/, { token: "@rematch", switchTo: "@ejsInSimpleState.root" }],
                ],
                ejsInSimpleState: [
                    [/<%=?/, "metatag.cs", "@ejsRootTopLevel"],
                    [/%>/, { token: "metatag.cs", switchTo: "@$S2.$S3" }],
                ],
                ejsRootTopLevel: [
                    [/%>/, "@rematch", "@pop"],
                    { include: "ejsCommon" }
                ],
                ejsRoot: [
                    [/<%=/, "delimiter.bracket.cs", "@ejsRoot"],
                    { include: "ejsCommon" }
                ],
                ejsCommon: [
                    [
                        /[a-zA-Z_]\w*/,
                        {
                            cases: {
                                "@ejsKeywords": { token: "keyword.cs" },
                                "@default": "identifier.cs"
                            }
                        }
                    ],
                    [/[\[\]]/, "delimiter.array.cs"],
                    [/[ \t\r\n]+/],
                    [/\/\/.*$/, "comment.cs"],
                    [/"([^"]*)"/, "string.cs"],
                    [/'([^']*)'/, "string.cs"],
                    [/[\+\-\*\%\&\|\^\~\!\=\<\>\/\?\;\:\.\,]/, "delimiter.cs"],
                    [/\d*\d+[eE]([\-+]?\d+)?/, "number.float.cs"],
                    [/\d*\.\d+([eE][\-+]?\d+)?/, "number.float.cs"],
                    [/0[xX][0-9a-fA-F']*[0-9a-fA-F]/, "number.hex.cs"],
                    [/0[0-7']*[0-7]/, "number.octal.cs"],
                    [/0[bB][0-1']*[0-1]/, "number.binary.cs"],
                    [/\d[\d']*/, "number.cs"],
                    [/\d/, "number.cs"]
                ],
            },
            ejsKeywords: [
                "abstract",
                "as",
                "async",
                "await",
                "base",
                "bool",
                "break",
                "by",
                "byte",
                "case",
                "catch",
                "char",
                "checked",
                "class",
                "const",
                "continue",
                "decimal",
                "default",
                "delegate",
                "do",
                "double",
                "descending",
                "explicit",
                "event",
                "extern",
                "else",
                "enum",
                "false",
                "finally",
                "fixed",
                "float",
                "for",
                "foreach",
                "from",
                "goto",
                "group",
                "if",
                "implicit",
                "in",
                "int",
                "interface",
                "internal",
                "into",
                "is",
                "lock",
                "long",
                "nameof",
                "new",
                "null",
                "namespace",
                "object",
                "operator",
                "out",
                "override",
                "orderby",
                "params",
                "private",
                "protected",
                "public",
                "readonly",
                "ref",
                "return",
                "switch",
                "struct",
                "sbyte",
                "sealed",
                "short",
                "sizeof",
                "stackalloc",
                "static",
                "string",
                "select",
                "this",
                "throw",
                "true",
                "try",
                "typeof",
                "uint",
                "ulong",
                "unchecked",
                "unsafe",
                "ushort",
                "using",
                "var",
                "virtual",
                "volatile",
                "void",
                "when",
                "while",
                "where",
                "yield",
                "model",
                "inject"
            ],
            escapes: /\\(?:[abfnrtv\\"']|x[0-9A-Fa-f]{1,4}|u[0-9A-Fa-f]{4}|U[0-9A-Fa-f]{8})/
        };
        return __toCommonJS(ejs_exports);
    })();
    return moduleExports;
});
