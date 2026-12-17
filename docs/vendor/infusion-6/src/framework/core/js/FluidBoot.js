/*
Copyright The Infusion copyright holders
See the AUTHORS.md file at the top-level directory of this distribution and at
https://github.com/fluid-project/infusion/raw/main/AUTHORS.md.

Licensed under the Educational Community License (ECL), Version 2.0 or the New
BSD license. You may not use this file except in compliance with one these
Licenses.

You may obtain a copy of the ECL 2.0 License and BSD License at
https://github.com/fluid-project/infusion/raw/main/Infusion-LICENSE.txt
*/

/* global module */

"use strict";

// The bootstrap of a page using Infusion - the one reference a page makes to the location of Infusion, which all of its
// other references reach through modules, e.g. %infusion-6/... or %imerss-bioinfo/...:
//     <script src="../vendor/infusion/src/framework/core/js/FluidBoot.js"></script>
// In the browser, this declares Infusion's module, as <fluid-module id="infusion-6">, at the directory holding it, and
// loads each of Infusion's files which a page requires, in order, as the page is parsed. Under node, where Infusion is
// already loaded, the same is done by fluid.expandBootScript in server-support.js, which reads this file's record of
// Infusion's files - and a hydrated or copied out page may be written with the script expanded into those files, or
// into the bundle of them built into dist - see fluid.writeBootScript.
// A page in development may mark the script with data-fluid-dev-mode:
//     <script src="../vendor/infusion/src/framework/core/js/FluidBoot.js" data-fluid-dev-mode></script>
// whereupon the checkout of Infusion named by the nearest moduleOverrides.json5 above it is booted in its place, if
// there is one - see fluidBoot.overriddenRoot. Without the attribute nothing is looked for, so that a page as deployed
// makes no requests beyond Infusion's own files.
// A page with no URL of its own to look above, e.g. a document of social.wiki run in a sandboxed frame, may instead name
// the moduleOverrides.json5 to be honoured, by the global `fluidModuleOverridesUrl`, set by a script before this one -
// e.g. only where its host is on the developer's own machine - or set it to null, so that none is looked for. A document
// of social.wiki may instead mark the script with data-fluid-dev-host, whereupon the file is looked for only at the origin
// of the window hosting it, should that be on the developer's own machine - see fluidBoot.hostOverridesUrl. Every module
// the file names is then overridden: Infusion
// by booting the checkout named in its place, and any other by the root at which its <fluid-module> is acquired - see
// fluid.acquireModules - recorded as the global `fluidModuleOverrides`.
// The script may name further files to be loaded after Infusion's own, in order, by data-fluid-scripts - each relative
// to Infusion's root, or qualified by a module declared earlier in the page, e.g. "%my-module/js/thing.js", so that
// they too are loaded from any checkout overriding their module:
//     <script src=".../FluidBoot.js" data-fluid-scripts="src/lib/fluid-lint/fluid-lint.js %my-module/js/thing.js"></script>
// A page which is its own model, rebuilding its own text from the materials it carries, marks the script with
// data-fluid-self-document, whereupon FluidSelfDocument.js is loaded before any of Infusion's files, so that it notes
// what the page parsed before Infusion renders anything - see that file.
(function () {
    const fluidBoot = {
        moduleName: "infusion-6",
        // The path of this file within Infusion
        bootPath: "src/framework/core/js/FluidBoot.js",
        // The files a page loads, in order, relative to Infusion's root directory
        files: [
            "src/framework/core/js/FluidCore.js",
            "src/framework/core/js/FluidSignals.js",
            "src/framework/core/js/Fluid.js",
            "src/framework/core/js/FluidModules.js",
            "src/framework/core/js/FluidIL.js",
            "src/framework/core/js/FluidView.js",
            "src/framework/core/js/FluidPTF.js",
            "src/framework/core/js/template-parser.js",
            // Last, since it boots the document as it runs - which, in a page already loaded, is at once, so that every
            // file it relies on, e.g. the template parser reading the SFCs it imports, must have loaded before it
            "src/framework/core/js/FluidView-browser.js"
        ],
        // The bundle of the same files, built by build.js
        builtFile: "dist/fluid.boot.min.js",
        // The file in a site's root, beside its package.json, naming checkouts of modules to be used in place of those
        // installed or vendored - see bin/boot.js
        overridesFile: "moduleOverrides.json5",
        // The attribute by which a page in development marks the script booting Infusion, so that overrides are
        // honoured
        devModeAttribute: "data-fluid-dev-mode",
        // The attribute naming further files to load after Infusion's own
        scriptsAttribute: "data-fluid-scripts",
        // The attribute by which a page asks to be a self-document, and the file then loaded first - see FluidSelfDocument.js
        selfDocumentAttribute: "data-fluid-self-document",
        selfDocumentPath: "src/framework/core/js/FluidSelfDocument.js",
        // The attribute by which a document of social.wiki asks that overrides be looked for only at the origin of the
        // window hosting it - see fluidBoot.hostOverridesUrl
        devHostAttribute: "data-fluid-dev-host",
        // The attribute marking each element this file writes, so that a page rebuilding its own text from what was
        // parsed may leave them out, as written by its bootstrap rather than by its author
        writtenAttribute: "data-fluid-boot-written"
    };

    /**
     * Parse the subset of JSON5 in which Infusion's own JSON5 files are written, e.g. a moduleOverrides.json5 or
     * fluid-components' editorEntries.json5 - JSON together with comments and trailing commas. Held here, the first of
     * Infusion's files, so that it is available before any other is loaded - and under node as fluid.parseJson5Subset,
     * or by requiring this file alone
     * @param {String} text - The text of the file
     * @return {any} The value it holds
     */
    fluidBoot.parseJson5Subset = function (text) {
        // Comments are removed only outside strings, so that a string holding "//" is kept whole
        const uncommented = text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (match, string) => string || "");
        return JSON.parse(uncommented.replace(/,(\s*[\]}])/g, "$1"));
    };

    /**
     * Fetch a moduleOverrides.json5 synchronously, since the page is still being parsed and Infusion's files must be
     * written into it in order.
     * @param {String} url - The URL of the file
     * @return {Object[]|null} Its entries, or null if there is no such file, or it cannot be read
     */
    fluidBoot.fetchOverrides = function (url) {
        let togo = null;
        try {
            const request = new XMLHttpRequest();
            request.open("GET", url, false);
            request.send();
            togo = request.status === 200 ? fluidBoot.parseJson5Subset(request.responseText) : null;
        } catch (e) {
            console.warn("Ignoring unreadable " + url + ": " + e.message);
        }
        return togo;
    };

    /**
     * Determine synchronously whether a file is served.
     * @param {String} url - The URL of the file
     * @return {Boolean} `true` if a request for it succeeds
     */
    fluidBoot.isServed = function (url) {
        let togo = false;
        try {
            const request = new XMLHttpRequest();
            request.open("HEAD", url, false);
            request.send();
            togo = request.status === 200;
        } catch (e) {
            togo = false;
        }
        return togo;
    };

    /**
     * Find the moduleOverrides.json5 to be honoured by a page in development - the one the page names by the global
     * `fluidModuleOverridesUrl`, should it name one, or else the nearest above the directory holding Infusion's root, up
     * to the root of the server. A checkout is reached only if it is served too, e.g. from a common parent of the site
     * and the checkout.
     * @param {String} root - The URL of the root of Infusion as booted, ending in "/"
     * @param {String} [named] - The URL of a moduleOverrides.json5 named by the page
     * @return {Object|null} `{entries, url}` - the file's entries, and its URL, against which their baseDirs resolve -
     * or null if there is none
     */
    fluidBoot.findOverrides = function (root, named) {
        let togo = null;
        if (named) {
            const entries = fluidBoot.fetchOverrides(named);
            togo = entries ? {entries, url: named} : null;
        } else {
            let directory = new URL("../", new URL(root, document.baseURI));
            let searching = true;
            while (searching) {
                const url = new URL(fluidBoot.overridesFile, directory).href;
                const entries = fluidBoot.fetchOverrides(url);
                if (entries) {
                    togo = {entries, url};
                    searching = false;
                } else if (directory.pathname === "/") {
                    searching = false;
                } else {
                    directory = new URL("../", directory);
                }
            }
        }
        return togo;
    };

    /**
     * The moduleOverrides.json5 of the host of a document of social.wiki, should it be on the developer's own machine. Such
     * a document runs in a sandboxed frame, with no URL of its own, but social.wiki's kernel tells it, before its scripts
     * run, the origin of the window hosting it, as the first member of the path of its guard (`window.guard.id` - see the
     * kernel's bridges/graffiti/identity.ts). Where that origin is on this machine - localhost, 127.0.0.1 or [::1], on any
     * port - the file at its root is named, so that a page published with its modules named at a CDN is previewed with
     * checkouts the host serves. Hosted anywhere else, e.g. at https://social.wiki, none is named, and no request is made.
     * @return {String|null} The URL of the file, or null if there is none to look for
     */
    fluidBoot.hostOverridesUrl = function () {
        let origin = null;
        try {
            origin = window.guard ? JSON.parse(window.guard.id)[0] : null;
        } catch (error) {
            origin = null;
        }
        const local = typeof(origin) === "string" && /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin);
        return local ? origin + "/" + fluidBoot.overridesFile : null;
    };

    /**
     * The roots of the modules a moduleOverrides.json5 names, by module
     * @param {Object} found - The file, as by fluidBoot.findOverrides
     * @return {Object<String, String>} The URL of each module's root, ending in "/", by module name
     */
    fluidBoot.overriddenModules = function (found) {
        return Object.fromEntries(found.entries.map(entry => [entry.moduleName, new URL(entry.baseDir.replace(/\/?$/, "/"), found.url).href]));
    };

    /**
     * Find the root of the checkout of Infusion which a moduleOverrides.json5 names in place of the Infusion a page
     * boots - so that a page in development boots the same Infusion as the site's tools do, wherever the site keeps
     * the Infusion it names, e.g. in node_modules or vendored into a directory it serves - see fluidBoot.findOverrides.
     * @param {String} root - The URL of the root of Infusion as booted, ending in "/"
     * @param {Object<String, String>} modules - The roots of the modules overridden, as by fluidBoot.overriddenModules
     * @param {String} overridesUrl - The URL of the file naming them, for the warning should Infusion's not be served
     * @return {String|null} The URL of the root of the checkout, ending in "/", or null if there is none to boot in
     * place of this one
     */
    fluidBoot.overriddenRoot = function (root, modules, overridesUrl) {
        const rootURL = new URL(root, document.baseURI);
        const overridden = modules[fluidBoot.moduleName];
        // A file naming this very Infusion leaves it to boot itself
        const candidate = overridden && overridden !== rootURL.href ? overridden : null;
        // A checkout which is not served, e.g. one above the root of the server, leaves this one to boot
        const togo = candidate && fluidBoot.isServed(candidate + fluidBoot.bootPath) ? candidate : null;
        if (candidate && !togo) {
            console.warn("Booting Infusion from " + rootURL.href + " since the checkout at " + candidate + " named by " +
                overridesUrl + " is not served");
        }
        return togo;
    };

    /**
     * Resolve one of the further files a page names by data-fluid-scripts - qualified by a module, e.g.
     * "%my-module/js/thing.js", against the root of any checkout overriding it, or else that of its <fluid-module>
     * declared earlier in the page, or else relative to Infusion's root
     * @param {String} file - The file, as named
     * @param {String} root - The URL of the root of Infusion, ending in "/"
     * @param {Object<String, String>} modules - The roots of the modules overridden
     * @return {String} The file's URL
     */
    fluidBoot.resolveScript = function (file, root, modules) {
        const match = /^%([^/]+)\/(.*)$/.exec(file);
        let togo;
        if (!match) {
            togo = root + file;
        } else if (match[1] === fluidBoot.moduleName) {
            togo = root + match[2];
        } else if (modules[match[1]]) {
            togo = modules[match[1]] + match[2];
        } else {
            const declared = document.querySelector(`fluid-module[id="${match[1]}"]`);
            const base = declared ? new URL(declared.getAttribute("src").replace(/\/?$/, "/"), document.baseURI).href : null;
            if (!base) {
                console.warn("Cannot load " + file + " since no module " + match[1] + " is declared before Infusion's bootstrap");
            }
            togo = base ? base + match[2] : null;
        }
        return togo;
    };

    if (typeof(module) !== "undefined" && module.exports) {
        module.exports = fluidBoot;
    } else {
        const script = document.currentScript;
        const src = script.getAttribute("src");
        const root = src.substring(0, src.length - fluidBoot.bootPath.length);
        const scripts = script.getAttribute(fluidBoot.scriptsAttribute) || "";
        const selfDocument = script.hasAttribute(fluidBoot.selfDocumentAttribute);
        // The file a page names, by fluidModuleOverridesUrl, or by data-fluid-dev-host that of its host, if any
        const named = window.fluidModuleOverridesUrl === undefined && script.hasAttribute(fluidBoot.devHostAttribute) ?
            fluidBoot.hostOverridesUrl() : window.fluidModuleOverridesUrl;
        // A page naming no file, by null, has none looked for, e.g. one published to a CDN
        const found = script.hasAttribute(fluidBoot.devModeAttribute) && named !== null ? fluidBoot.findOverrides(root, named) : null;
        const modules = found ? fluidBoot.overriddenModules(found) : (window.fluidModuleOverrides || {});
        if (found) {
            // Honoured by fluid.acquireModules, as each <fluid-module> is acquired
            window.fluidModuleOverrides = modules;
        }
        const overriddenRoot = found ? fluidBoot.overriddenRoot(root, modules, found.url) : null;
        const written = fluidBoot.writtenAttribute + "=\"\"";
        if (window.fluidSuppressBoot) {
            // A document which is only the source of a copy run elsewhere, e.g. at the top level of social.wiki's kernel,
            // which serialises it - see FluidView-browser.js - is left as written, for the copy to boot itself
        } else if (overriddenRoot) {
            // The checkout's own copy of this file boots it, declaring its module at its own root. Its script bears no
            // data-fluid-dev-mode, so that it does not look for overrides again, and names the same further files, and is
            // a self-document's if this is, so that the checkout's FluidSelfDocument.js is loaded
            const further = scripts ? ` ${fluidBoot.scriptsAttribute}="${scripts.replace(/"/g, "&quot;")}"` : "";
            const self = selfDocument ? ` ${fluidBoot.selfDocumentAttribute}=""` : "";
            document.write(`<script src="${overriddenRoot}${fluidBoot.bootPath}"${further}${self} ${written}></script>`);
        } else {
            // A page written by hydrate.js already holds the module's declaration
            if (!document.querySelector(`fluid-module[id="${fluidBoot.moduleName}"]`)) {
                document.write(`<fluid-module id="${fluidBoot.moduleName}" src="${root}" ${written}></fluid-module>`);
            }
            // First of all, so that it notes what the page parsed before Infusion renders anything
            if (selfDocument) {
                document.write(`<script src="${root}${fluidBoot.selfDocumentPath}" ${written}></script>`);
            }
            fluidBoot.files.forEach(file => {
                document.write(`<script src="${root}${file}" fluid-hydrated="%${fluidBoot.moduleName}" ${written}></script>`);
            });
            scripts.split(/\s+/).filter(file => file).map(file => fluidBoot.resolveScript(file, root, modules)).filter(url => url)
                .forEach(url => document.write(`<script src="${url}" ${written}></script>`));
        }
    }
})();
