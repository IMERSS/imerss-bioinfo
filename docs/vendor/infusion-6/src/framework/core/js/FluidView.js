"use strict";

// import fluid from "./FluidIL.js"

const fluidViewScope = function (fluid) {
    const $m = fluid.metadataSymbol;
    const $t = fluid.proxySymbol;

    /**
     * @typedef {Object} VNode
     * @property {String} [tag] - The tag name of the element (e.g., 'div', 'span').
     * @property {Object<String, String>} [attrs] - A key-value map of the element's attributes.
     * @property {Object<String, String>} [defaultAttrs] - Attributes applied to the element only if it does not already have them
     * @property {Object<String, Boolean>} [class] - A map of strings to `true` determining whether a CSS class name is present on the node
     * @property {VNode[]} [children] - An array of child virtual nodes.
     * @property {String} [text] - The text content in the case this VNode represents a DOM TextNode.
     * @property {Shadow} [shadow] - The shadow for a component for which this vnode is the template root
     * @property {Number} [_id] - The id of this vnode
     *
     * @property {VNode|null} [parentNode] - For an active vTree (not a template) stores its parent node
     *
     * @property {signal<HTMLElement>|undefined} [elementSignal] - A signal that resolves to the corresponding DOM element.
     * @property {Function[]} [renderEffects] - An array of effects that manage updates to the corresponding DOM element
     * @property {Object<String, Signal>} [boundAttrs] - Signals for the values of attributes bound in the template, indexed by attribute name
     */

    /**
     * Converts a single DOM Element node to a VNode
     *
     * @param {HTMLElement} element - The DOM element to convert.
     * @return {VNode} The virtual node representation of the element.
     */
    fluid.elementToVNode = function (element) {
        const tag = element.tagName.toLowerCase();
        const attrs = {};

        for (let i = 0; i < element.attributes.length; i++) {
            const attr = element.attributes[i];
            attrs[attr.name] = attr.value;
        }
        // Could also have members:
        // elementSignal/renderEffects
        return {tag, attrs};
    };

    fluid.svgTags = new Set([
        "svg", "circle", "ellipse", "line", "path", "polygon", "polyline",
        "rect", "g", "defs", "marker", "mask", "pattern", "symbol", "use",
        "view", "text", "tspan", "textPath", "filter", "feGaussianBlur",
        "feOffset", "feBlend", "feColorMatrix", "feComponentTransfer",
        "feComposite", "feFlood", "feImage", "feMerge", "feMorphology",
        "feTile", "feTurbulence", "clipPath", "foreignObject", "linearGradient",
        "radialGradient", "stop"
    ]);

    /**
     * Creates a DOM node from a virtual node (VNode), either a text node or an element node.
     *
     * @param {Document} dokkument - The document object used to create DOM nodes.
     * @param {VNode} vnode - The virtual node to convert into a DOM node.
     * @return {Node} - A newly created DOM node corresponding to the VNode.
     */
    fluid.nodeFromVNode = function (dokkument, vnode) {
        if (typeof(vnode) === "string") {
            return dokkument.createTextNode(vnode);
        } else if (vnode.text !== undefined) {
            return dokkument.createTextNode(fluid.isSignal(vnode.text) ? "" : vnode.text);
        } else {
            return fluid.svgTags.has(vnode.tag)
                ? dokkument.createElementNS("http://www.w3.org/2000/svg", vnode.tag)
                : dokkument.createElement(vnode.tag);
        }
    };

    /**
     * Checks whether a DOM node matches a given virtual node (VNode).
     *
     * @param {Node} node - The actual DOM node to compare.
     * @param {VNode} vnode - The virtual node to match against.
     * @return {Boolean} - `true` if the node matches the vnode, otherwise `false`.
     */
    fluid.matchNodeToVNode = function (node, vnode) {
        if (typeof(vnode) === "string" || vnode.text) {
            return node.nodeType === 3 /* Node.TEXT_NODE */;
        } else {
            return node.nodeType === 1 /* Node.ELEMENT_NODE */ && node.tagName.toLowerCase() === vnode.tag;
        }
    };

    /**
     * Create a live `Signal` that tracks elements matching a CSS selector within a DOM subtree.
     * The signal updates whenever matching elements are added or removed.
     * @param {String} selector - The CSS selector to match elements.
     * @param {Element|Document|null} [root=null] - The root element to observe; defaults to `document` if `null`.
     * @param {Document} [dokkument=document] - The document object to use for querying and observing.
     * @return {Signal<Array<Element>>} A signal containing the current list of matching elements.
     */
    fluid.liveQuerySelectorAll = function (selector, root = null, dokkument = document) {
        const togo = fluid.cell([], {name: "liveQuerySelectorAll for " + selector});
        const context = root || dokkument;

        const updateMatches = () => {
            const upcoming = Array.from(context.querySelectorAll(selector));
            if (!fluid.arrayEqual(togo.get(), upcoming)) {
                togo.set(upcoming);
            }
        };
        const window = dokkument.defaultView;

        const observer = new window.MutationObserver(() => {
            // TODO: Could do better, I guess, by observing updates in a finegrained way but this is just fine for now
            updateMatches();
        });

        const init = () => {
            observer.observe(context, {
                childList: true,
                subtree: true
            });
            updateMatches();
        };
        // Despite widespread explanations to the contrary, MutationObserver will not register correctly before document is loaded
        fluid.applyOnLoad(init);

        // TODO: Go with our wierd "Effect" contract for now, need to make a general "disposable" contract
        togo.dispose = () => observer.disconnect();
        return togo;
    };

    /**
     * Create a computed `Signal` that tracks the first element matching a CSS selector within a DOM subtree.
     * If no element matches, the signal yields an "unavailable" placeholder.
     * @param {String} selector - The CSS selector to match a single element.
     * @param {Element|null} [root=null] - The root element to observe; defaults to `document` if `null`.
     * @param {Document} [dokkument=document] - The document object to use for querying and observing.
     * @return {Signal<Element|Object>} A signal containing the first matching element or an "unavailable" placeholder.
     */
    fluid.liveQuerySelector = function (selector, root = null, dokkument = document) {
        const noElement = fluid.unavailable({cause: "No element matches selector " + selector, variety: "config"});
        const querySignal = fluid.liveQuerySelectorAll(selector, root, dokkument);
        const togo = fluid.cell(undefined, {name: `{liveQuerySelector for ${selector}`})
            .computed( (query) => query.length === 0 ? noElement : query[0], [querySignal]);
        togo.dispose = querySignal.dispose;
        return togo;
    };

    /**
     * Finds all child nodes of a given virtual or physical node that match a specified tag name.
     * For virtual nodes, this implementation only supports exact matches by tag name.
     *
     * @param {VNode|Element} node - The virtual or DOM node whose children are to be searched.
     * @param {String} selector - The tag name to match (case-insensitive).
     * @return {VNode[]} An array of child VNodes that match the specified tag name.
     */
    fluid.querySelectorAll = function (node, selector) {
        if (fluid.isDOMNode(node)) {
            const nodes = [...node.querySelectorAll(selector)];
            return nodes.map(node => fluid.domToVDom(node));
        } else {
            const results = [];
            if (node.children) {
                node.children.forEach(child => {
                    if (child.tag === selector) {
                        results.push(child);
                    }
                    results.push(...fluid.querySelectorAll(child, selector));
                });
            }
            return results;
        }
    };

    // No longer used on templates supplied in string form, which uses template-parser.js,
    // but used in fluid.captureViewTemplate for in-DOM templates
    /**
     * Converts a DOM tree into a virtual DOM representation.
     *
     * @param {Node} node - The root node of the DOM to convert.
     * @return {VNode|null} A virtual DOM representation of the tree, or null if the node type is not supported.
     */
    fluid.domToVDom = function (node) {
        if (node.nodeType === 3 /* Node.TEXT_NODE */) {
            const text = node.nodeValue;
            return text === "" ? null : {text};
        }
        if (node.nodeType === 1 /* Node.ELEMENT_NODE */) {
            const togo = fluid.elementToVNode(node);

            const children = [];
            for (let i = 0; i < node.childNodes.length; ++i) {
                const child = fluid.domToVDom(node.childNodes[i]);
                if (child !== null) {
                    children.push(child);
                }
            }
            togo.children = children;
            return togo;
        }
        return null; // Ignore other node types (comments, etc.)
    };

    fluid.importOneUrlResource = function (layerName, relPath) {
        return {
            url: fluid.importMap[layerName].urlBase + relPath,
            variety: "importUrlResource"
        };
    };

    fluid.importUrlResource = function (layerName, relPath) {
        return typeof(relPath) === "string" ? fluid.importOneUrlResource(layerName, relPath) :
            Array.isArray(relPath) ? relPath.map(oneRelPath => fluid.importOneUrlResource(layerName, oneRelPath)) : null;
    };

    /**
     * Converts a virtual DOM node (VNode) into a real DOM node and applies its children.
     * This function creates the root DOM node from the given VNode and then recursively
     * patches its children to ensure the DOM structure matches the virtual DOM tree.
     * @param {Document} dokkument - The document object used to create DOM nodes.
     * @param {VNode} vnode - The virtual DOM node to convert into a real DOM node.
     * @return {Node} The root DOM node corresponding to the VNode.
     */
    fluid.vNodeToDom = function (dokkument, vnode) {
        const root = fluid.nodeFromVNode(dokkument, vnode);
        fluid.patchChildren(vnode, root);
        return root;
    };

    // Formerly called at the end of every injected script to confirm that its evaluation completed - retained as a
    // no-op so that pages hydrated whilst it was, which still call it, continue to boot. See
    // fluid.applyEvaluatedScriptInjection for how a failed evaluation is now detected
    fluid.scriptInjectionComplete = function () {
    };

    /**
     * Wrap source text in a function scope without disturbing its line numbers. The prefix shares line 1 with the original
     * text so that only columns on that line shift, and any leading "use strict" remains in the function's directive
     * prologue. An inline script of a Single File Component, whose record bears `sfcLayer`, is also bracketed by calls to
     * `fluid.beginSFCScript` and `fluid.endSFCScript`, so that the definition of the SFC's own layer is augmented
     * however the script comes to be evaluated - whether injected, or run from the markup of a document built
     * statically. A script of "global" scope has no function scope, so that a "use strict" leading such a script would
     * follow the call to `fluid.beginSFCScript` and lose its effect.
     * @param {String} text - The source text to be wrapped.
     * @param {String} absUrl - The absolute URL to be reported to the debugger.
     * @param {String} scope - A injection scope style - "global" is supported
     * @param {InjectRecord} [injRec] - The injection record of the script
     * @return {String} The wrapped source, ready for insertion into a script element.
     */
    fluid.wrapScriptSource = function (text, absUrl, scope, injRec) {
        const sfcLayer = injRec?.sfcLayer;
        const begin = sfcLayer ? `fluid.beginSFCScript(${JSON.stringify(sfcLayer)}, ${JSON.stringify(injRec.nodeId)}, ${!!injRec.sfcTemplate});` : "";
        return begin + (scope !== "global" ? "(function () {" : "") + text +
            (scope !== "global" ? "\n}).call(globalThis);" : "") +
            (sfcLayer ? "\nfluid.endSFCScript();" : "") +
            // The script of an SFC supplied as text, e.g. a site's widget, has no URL - it is named by its layer, so
            // that a stack through it, e.g. in the report of a timer left pending by a build, names where it is
            "\n//# sourceURL=" + (absUrl || (sfcLayer ? "fluid-sfc:" + sfcLayer : absUrl));
    };

    /**
     * Fetch the text of an injected resource, bypassing any cached copy so that reloads observe the current file.
     * @param {String} url - The absolute URL of the resource.
     * @return {Promise<String>} A promise for the resource's text, rejecting on a network or HTTP failure.
     */
    fluid.fetchInjectionText = function (url) {
        return fetch(url, {cache: "no-cache"}).then(response => {
            if (response.ok) {
                return response.text();
            } else {
                throw new Error(`HTTP ${response.status} ${response.statusText} fetching ${url}`);
            }
        });
    };

    /**
     * Find the node after which a fresh injection is placed in a document - the last node injected into it, or else its
     * last `<fluid-import>`, which may lie in its head or its body. Injections are so placed in the order they are made,
     * after the bootstrap of Infusion and the imports which demand them and before any stylesheet or script which the
     * page holds after its imports, whether the document is still being parsed, as when a page boots in the browser, or
     * complete, as when it is rendered under node. So a hydrated page, whose injected scripts run as it is parsed, runs
     * them only once Infusion is loaded, and the cascade of a page's own stylesheets over those of its Single File
     * Components is the same in its hydrated form as in its minimal one.
     * @param {Document} dokkument - The document into which a node is injected.
     * @return {Node|null} The node after which it is placed, or `null` if it is to be appended to the head.
     */
    fluid.injectionAnchor = function (dokkument) {
        const last = dokkument.fluidLastInjected;
        const imports = dokkument.querySelectorAll("fluid-import");
        return last && last.isConnected !== false && last.parentNode ? last :
            imports.length > 0 ? imports[imports.length - 1] : null;
    };

    /**
     * Connect a freshly built injection node to the document, replacing any existing node with the same id or else
     * placing it after the anchor found by `fluid.injectionAnchor`.
     * @param {Document} dokkument - The document into which the node is injected.
     * @param {Element|null} existing - Any existing node with the injection's id.
     * @param {Element} fresh - The fresh node, which must already carry the injection's id.
     */
    fluid.swapInjectedNode = function (dokkument, existing, fresh) {
        fresh.flInjected = true;
        if (existing) {
            existing.replaceWith(fresh);
        } else {
            const anchor = fluid.injectionAnchor(dokkument);
            if (anchor) {
                anchor.parentNode.insertBefore(fresh, anchor.nextSibling);
            } else {
                dokkument.head.appendChild(fresh);
            }
        }
        dokkument.fluidLastInjected = fresh;
    };

    /**
     * Commit a script injection. Since a script element evaluates only once, on connection, every commit builds a fresh
     * element. Evaluation happens synchronously during the swap, reporting any syntax or runtime error to the window's
     * error event where a temporary listener captures it. A script which cannot run at all - in a document with no
     * window, or one refused by a content security policy - is reported as a failure, as is any error captured.
     * @param {DocInjectionRecord} docInjRec - The injection payload, whose `material` holds members `text` and `sourceUrl`.
     * @param {Element|null} existing - Any existing node with the injection's id.
     * @return {Boolean|Unavailable} `true` if evaluation completed, otherwise an unavailable value describing the failure.
     */
    fluid.applyScriptInjection = function ({dokkument, injRec, material}, existing) {
        let togo;
        if (injRec.client && !fluid.hostEvaluatesClientScripts()) {
            togo = fluid.recordClientScriptInjection(dokkument, injRec, existing);
        } else {
            togo = fluid.applyEvaluatedScriptInjection({dokkument, injRec, material}, existing);
        }
        return togo;
    };

    // `true` whilst a document is being rendered statically, e.g. by hydrate.js, rather than live in the browser - set
    // by fluid.loadAndBootDocument in server-support.js before the document is booted. A design may consult it, e.g. to
    // record in the static rendering what the browser may reuse rather than compute again. It no longer determines
    // what a component fetches - a document is rendered statically from the same data as in the browser - see FLUID-7032
    fluid.renderingStatically = false;

    /** Placeholders - see FLUID-7032 **/

    // A placeholder is a minimal representative of the data which a layer needs in order to instantiate correctly and
    // render the majority of its content, for use by basic rendering test fixtures and by authoring tools. A layer
    // names one as the default of a member holding a URL, as a URL of the scheme "placeholder:", e.g.
    //     url: "placeholder://fluid.tests.rt.app/records"
    // naming the resource "records" declared by the layer "fluid.tests.rt.app". A fixture uses the layer as it is, and
    // so is rendered from the placeholder - a runnable application overrides the member with the URL of its real data,
    // from which it is rendered, statically as in the browser. Since a placeholder is as minimal as possible, it is
    // always held inline, by a top-level block of the layer's Single File Component, so that it travels with the SFC
    // wherever it is copied - as text, or, if it is binary, encoded in base64:
    //     <placeholder name="records" type="application/json">[{"name": "Placeholder"}]</placeholder>
    //     <placeholder name="viz" type="application/octet-stream" encoding="base64">H4sIAAAAAAAA...</placeholder>
    // or else by fluid.registerPlaceholder. Such a block may be written from a file by
    // src/framework/server/inlinePlaceholder.js. See fluid.resolveUrl for how a placeholder's URL is resolved

    // The scheme of the URL of a placeholder
    fluid.placeholderScheme = "placeholder:";

    // The pattern of the URL of a placeholder - placeholder://{layerName}/{resourceName}
    fluid.placeholderUrlRegex = /^placeholder:\/\/([^/]+)\/(.+)$/;

    /**
     * @typedef {Object} PlaceholderResource
     * @property {String} text - The material itself - as text, or encoded as base64 if `encoding` is "base64"
     * @property {String} [encoding] - "base64" if the material is binary, encoded in `text` as base64
     * @property {String} [type] - The media type of the material, by default "application/json"
     * @property {String} [blobUrl] - The Blob URL allocated for the material once it is first resolved
     */

    /** @type {Object<String, PlaceholderResource>} Map of "{layerName}/{resourceName}" to the resource fulfilling it */
    fluid.placeholderStore = Object.create(null);

    /**
     * Declare the material fulfilling a placeholder of a layer, replacing any declared before, e.g. by an earlier
     * version of the layer's Single File Component
     * @param {String} layerName - The name of the layer declaring the placeholder
     * @param {String} resourceName - The name of the resource
     * @param {PlaceholderResource} resource - The material
     */
    fluid.registerPlaceholder = function (layerName, resourceName, resource) {
        const key = layerName + "/" + resourceName;
        const existing = fluid.placeholderStore[key];
        if (existing?.blobUrl) {
            URL.revokeObjectURL(existing.blobUrl);
        }
        fluid.placeholderStore[key] = {...resource};
        const waiters = fluid.placeholderWaiters[key];
        if (waiters) {
            delete fluid.placeholderWaiters[key];
            waiters.forEach(waiter => waiter.resolve());
        }
    };

    /**
     * @typedef {Object} PlaceholderWaiter
     * @property {Function} resolve - Called once the placeholder is declared
     * @property {Function} reject - Called with an Error if the SFC of its layer is parsed without declaring it
     */

    /** @type {Object<String, PlaceholderWaiter[]>} Map of the key of a placeholder not yet declared to those awaiting
     * its declaration - see fluid.resolveUrl */
    fluid.placeholderWaiters = Object.create(null);

    /**
     * Describe the error of a placeholder whose material is not declared
     * @param {String} url - The URL of the placeholder
     * @param {String} layerName - The name of the layer it names
     * @param {String} resourceName - The name of the resource it names
     * @return {String} The description of the error
     */
    fluid.undeclaredPlaceholderMessage = (url, layerName, resourceName) => `No material has been declared for placeholder ${url} - `
        + `expected a <placeholder name="${resourceName}"> block in the Single File Component of layer ${layerName}, or a `
        + "call to fluid.registerPlaceholder";

    /**
     * Fail whatever still awaits a placeholder of a layer, once the Single File Component of the layer has been parsed
     * without declaring it
     * @param {String} layerName - The name of the layer
     */
    fluid.rejectPlaceholderWaiters = function (layerName) {
        Object.keys(fluid.placeholderWaiters).filter(key => key.startsWith(layerName + "/")).forEach(key => {
            const waiters = fluid.placeholderWaiters[key];
            delete fluid.placeholderWaiters[key];
            const resourceName = key.substring(layerName.length + 1);
            const message = fluid.undeclaredPlaceholderMessage(`placeholder://${key}`, layerName, resourceName);
            waiters.forEach(waiter => waiter.reject(new Error(message)));
        });
    };

    /**
     * Decode material encoded as base64, ignoring any whitespace with which it is wrapped
     * @param {String} text - The encoded material
     * @return {Uint8Array} The decoded bytes
     */
    fluid.decodeBase64 = function (text) {
        const binary = atob(text.replace(/\s+/g, ""));
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; ++i) {
            bytes[i] = binary.charCodeAt(i);
        }
        return bytes;
    };

    /**
     * Resolve the URL of a placeholder whose material has been declared, allocating a Blob URL for its material when
     * it is first resolved
     * @param {PlaceholderResource} resource - The material declared for it
     * @return {String} The Blob URL to be fetched
     */
    fluid.resolvePlaceholderResource = function (resource) {
        if (!resource.blobUrl) {
            const content = resource.encoding === "base64" ? fluid.decodeBase64(resource.text) : resource.text;
            resource.blobUrl = URL.createObjectURL(new Blob([content], {type: resource.type || "application/json"}));
        }
        return resource.blobUrl;
    };

    /**
     * Determine whether a URL is that of a placeholder - see fluid.placeholderScheme
     * @param {any} url - The URL
     * @return {Boolean} `true` if it is a String of the scheme "placeholder:"
     */
    fluid.isPlaceholderUrl = url => typeof(url) === "string" && url.startsWith(fluid.placeholderScheme);

    /**
     * Resolve a URL to one which may be fetched. A URL of a placeholder, placeholder://{layerName}/{resourceName}, is
     * resolved through the material declared for it, to a Blob URL allocated once it is first resolved. A module-relative URL, e.g. "%my-module/data/records.json", is resolved
     * through `fluid.module.resolvePath`, and any other URL is returned unchanged. A Blob URL is local to the document
     * fetching it, and is never to be written into markup.
     * A placeholder is resolved once its material is declared. If it is not yet declared, and the Single File Component
     * of its layer is not yet parsed - as in a hydrated document, whose layers are defined by the scripts in its markup
     * before their SFCs are loaded - a promise is returned for its URL once it is declared, which is rejected if the SFC
     * is parsed without declaring it.
     * @param {String} url - The URL to be resolved
     * @return {String|Promise<String>|fluid.unavailable} The URL to be fetched, a promise for it, or an unavailable
     * value if the URL is that of a placeholder which its layer's parsed SFC does not declare
     */
    fluid.resolveUrl = function (url) {
        let togo;
        if (fluid.isPlaceholderUrl(url)) {
            const match = fluid.placeholderUrlRegex.exec(url);
            const key = match && match[1] + "/" + match[2];
            const resource = key && fluid.placeholderStore[key];
            const sfcParsed = match && fluid.sfcStore[match[1]]?.loadCompletion?._value === true;
            if (resource) {
                togo = fluid.resolvePlaceholderResource(resource);
            } else if (match && !sfcParsed) {
                togo = new Promise((resolve, reject) => fluid.pushArray(fluid.placeholderWaiters, key, {resolve, reject}))
                    .then(() => fluid.resolvePlaceholderResource(fluid.placeholderStore[key]));
            } else {
                togo = fluid.unavailable({message: match ? fluid.undeclaredPlaceholderMessage(url, match[1], match[2]) :
                    `Malformed placeholder URL ${url} - expected placeholder://{layerName}/{resourceName}`, variety: "error"});
            }
        } else {
            togo = fluid.module.resolvePath(url);
        }
        return togo;
    };

    /**
     * Declare the placeholders held by the top-level `<placeholder>` blocks of a Single File Component - see
     * fluid.registerPlaceholder. Each block's material is read verbatim from the SFC's text. A placeholder is always
     * held inline, so that it travels with its SFC - a block with a `src` is rejected.
     * @param {VNode} vTree - The parsed SFC
     * @param {String} layerName - The name of the layer defined by the SFC
     * @param {String} text - The text of the SFC
     */
    fluid.registerSFCPlaceholders = function (vTree, layerName, text) {
        fluid.sfcBlocks(vTree, "placeholder").forEach(node => {
            const attrs = node.attrs || {};
            if (!attrs.name) {
                fluid.log(fluid.logLevel.FAIL, `Error in SFC for ${layerName}: a <placeholder> block has no name`);
            } else if (attrs.src) {
                fluid.log(fluid.logLevel.FAIL, `Error in SFC for ${layerName}: <placeholder name="${attrs.name}"> refers to `
                    + `${attrs.src} - a placeholder is held inline, encoded in base64 if it is binary. Write it into the SFC `
                    + "with src/framework/server/inlinePlaceholder.js");
            } else {
                fluid.registerPlaceholder(layerName, attrs.name, {text: fluid.sfcBlockInnerText(text, node),
                    type: attrs.type, encoding: attrs.encoding});
            }
        });
    };

    // A mixin for a component which fetches data from its `url`, e.g. fluid.jsonReader, whose `url` may be that of a
    // placeholder - its `isPlaceholder` is then `true`. Each such component is listed in fluid.withPlaceholder.instances,
    // so that the hydrater can find, without knowing the design, which of a page's components are rendered from
    // placeholders - see fluid.documentPlaceholders in server-support.js
    fluid.def("fluid.withPlaceholder", {
        // url: String - relative to the document, module-relative, or that of a placeholder - see fluid.resolveUrl
        isPlaceholder: "$compute:fluid.isPlaceholderUrl({self}.url)",
        fetchUrl: "$compute:fluid.resolveUrl({self}.url)",
        registration: {
            $bindable: {
                bind: "fluid.withPlaceholder.register({self})",
                unbind: "fluid.withPlaceholder.deregister({boundValue})"
            }
        }
    });

    // Each component bearing fluid.withPlaceholder which is live
    fluid.withPlaceholder.instances = new Set();

    fluid.withPlaceholder.register = function (that) {
        fluid.withPlaceholder.instances.add(that);
        return that;
    };

    fluid.withPlaceholder.deregister = function (that) {
        fluid.withPlaceholder.instances.delete(that);
    };

    /**
     * Determine whether any of a set of components bearing `fluid.withPlaceholder` is rendered from a placeholder - e.g.
     * to decide whether what holds them is
     * @param {...Boolean} isPlaceholders - The `isPlaceholder` member of each component
     * @return {Boolean} `true` if any of them fetches a placeholder
     */
    fluid.withPlaceholder.any = (...isPlaceholders) => isPlaceholders.some(isPlaceholder => isPlaceholder);

    // A loader for a JSON file at `url`, which may be that of a placeholder - see fluid.resolveUrl. Its `data` member
    // is pending until the file has been loaded and parsed
    fluid.def("fluid.jsonReader", {
        $layers: "fluid.component",
        // url: String
        fetchUrl: "$compute:fluid.resolveUrl({self}.url)",
        data: "$compute:fluid.fetchJSON({self}.fetchUrl)"
    });

    /**
     * Express a URL relative to a base URL, e.g. that of a document, if they share an origin - so that a document
     * written to a file, e.g. by a static build, refers to its resources wherever it is served from
     * @param {String|URL} base - The base URL
     * @param {String} target - The URL to be expressed, which may itself be relative to the base
     * @return {String} The relative URL, or the absolute URL if the two have different origins
     */
    fluid.relativeUrl = function (base, target) {
        const baseUrl = new URL(base);
        const targetUrl = new URL(target, baseUrl);
        let togo;
        if (baseUrl.protocol === targetUrl.protocol && baseUrl.host === targetUrl.host) {
            const baseSegs = baseUrl.pathname.split("/").slice(0, -1);
            const targetSegs = targetUrl.pathname.split("/");
            let common = 0;
            while (common < baseSegs.length && common < targetSegs.length - 1 && baseSegs[common] === targetSegs[common]) {
                ++common;
            }
            togo = [...new Array(baseSegs.length - common).fill(".."), ...targetSegs.slice(common)].join("/") + targetUrl.search + targetUrl.hash;
        } else {
            togo = targetUrl.href;
        }
        return togo;
    };

    /**
     * Determine whether the host runs the scripts held in a document's markup as it loads, as a browser does. A
     * document rendered by a static build holds the scripts injected for its Single File Components - where the host
     * has run them, they are adopted rather than injected afresh - see `fluid.adoptMarkupInjections`. A host which
     * does not, e.g. node, declares so by supplying `fluidHost.runsMarkupScripts: false` in its global object
     * @return {Boolean} `true` if scripts in markup have been run
     */
    fluid.hostRunsMarkupScripts = function () {
        return fluid.global.fluidHost?.runsMarkupScripts ?? true;
    };

    /**
     * Find the script in a document's markup, written by a static build, which was injected from a given source - see
     * `fluid-src` as written by the injection styles
     * @param {Document} dokkument - The document
     * @param {String} url - The absolute URL of the script's source
     * @return {Element|undefined} The script element, if it is present and has not been injected by this session
     */
    fluid.markupScriptFrom = function (dokkument, url) {
        const location = fluid.documentLocation(dokkument);
        return [...dokkument.querySelectorAll("script[fluid-src]")].find(node => !node.flInjected &&
            new URL(node.getAttribute("fluid-src"), location).href === new URL(url, location).href);
    };

    /**
     * Adopt the injections of a Single File Component which a document's markup already holds, e.g. as written by a
     * static build of the document, rather than injecting them afresh - so that a script is not run a second time, nor
     * a stylesheet loaded again. Styles and symbols are always adopted. Scripts are adopted only where the host has run
     * those in the markup - see `fluid.hostRunsMarkupScripts`. An adopted injection is taken to be the one its record
     * describes, since the document was rendered from the same SFC - should the SFC change, it is injected afresh.
     * @param {Document} dokkument - The document
     * @param {Object<String, InjectRecord>} injRecs - The injection records of the SFC
     * @param {String} [layerName] - The layer of the SFC, which claims any script it adopts
     * @return {Object<String, InjectRecord>} The records adopted, keyed by node id
     */
    fluid.adoptMarkupInjections = function (dokkument, injRecs, layerName) {
        const adopted = {};
        Object.values(injRecs).forEach(injRec => {
            const node = dokkument.getElementById(injRec.nodeId);
            if (node && !node.flInjected && (injRec.variety !== "script" || fluid.hostRunsMarkupScripts())) {
                node.flInjected = true;
                adopted[injRec.nodeId] = injRec;
                // A script adopted is claimed, as one injected would be, so that another SFC referring to it, e.g. a
                // library shared by a family of SFCs, does not inject it again - see fluid.claimSharedScripts
                if (injRec.variety === "script" && injRec.url && layerName) {
                    fluid.claimAdoptedScript(dokkument, layerName, injRec.url);
                }
            }
        });
        return adopted;
    };

    /**
     * Record that an SFC has adopted a script from a document's markup, which has executed, as its claim of the script -
     * see fluid.claimSharedScripts
     * @param {Document} dokkument - The document
     * @param {String} layerName - The layer of the SFC adopting the script
     * @param {String} url - The script's URL, as its injection record holds it
     */
    fluid.claimAdoptedScript = function (dokkument, layerName, url) {
        let claims = fluid.sharedScriptClaims.get(dokkument);
        if (!claims) {
            claims = new Map();
            fluid.sharedScriptClaims.set(dokkument, claims);
        }
        const key = fluid.module.resolvePath(url);
        if (!claims.has(key)) {
            claims.set(key, {layerName, done: Promise.resolve(), resolve: fluid.identity});
        }
    };

    /**
     * Determine whether the host evaluates scripts which are payload for the browser alone, bearing `fluid-client`. A
     * real browser does - a host mocking one, e.g. the node test runner, declares that it does not by supplying
     * `fluidHost.evaluatesClientScripts: false` in its global object
     * @return {Boolean} `true` if such scripts are evaluated
     */
    fluid.hostEvaluatesClientScripts = function () {
        return fluid.global.fluidHost?.evaluatesClientScripts ?? true;
    };

    /**
     * The layers whose Single File Components hold a script for the browser alone, bearing `fluid-client`, e.g. one
     * loading a widget library. In a host which does not evaluate such scripts, e.g. a static build, the effects these
     * layers write are not run, since they may rely on what the script defines, e.g. a global `window.Chart`, which
     * would never arrive - see fluid.isClientOnlyEffect
     * @type {Set<String>}
     */
    fluid.clientScriptLayers = new Set();

    /**
     * Record in a document a script for the browser alone which the host does not evaluate, as a link to its source
     * @param {Document} dokkument - The document into which the script is injected
     * @param {InjectRecord} injRec - The injection record, whose `url` is the script's URL
     * @param {Element|null} existing - Any existing node with the injection's id
     * @return {Boolean} `true`, since recording the script cannot fail
     */
    fluid.recordClientScriptInjection = function (dokkument, injRec, existing) {
        const fresh = dokkument.createElement("script");
        const src = fluid.module.resolveRelativePath(fluid.documentLocation(dokkument), injRec.url);
        fresh.setAttribute("src", src);
        fresh.setAttribute("fluid-src", src);
        fresh.setAttribute("fluid-client", "");
        fresh.id = injRec.nodeId;
        fluid.swapInjectedNode(dokkument, existing, fresh);
        return true;
    };

    /**
     * Commit a script injection by evaluating it - see `fluid.applyScriptInjection`
     * @param {DocInjectionRecord} docInjRec - The injection payload, whose `material` holds members `text` and `sourceUrl`.
     * @param {Element|null} existing - Any existing node with the injection's id.
     * @return {Boolean|Unavailable} `true` if evaluation completed, otherwise an unavailable value describing the failure.
     */
    fluid.applyEvaluatedScriptInjection = function ({dokkument, injRec, material}, existing) {
        let togo;
        const fresh = dokkument.createElement("script");
        fresh.text = fluid.wrapScriptSource(material.text, material.sourceUrl, injRec.scope, injRec);
        fresh.id = injRec.nodeId;
        if (injRec.client) {
            fresh.setAttribute("fluid-client", "");
        }
        // A script from a source records it, so that a static build of the document may be adopted - see fluid.markupScriptFrom
        if (injRec.url) {
            fresh.setAttribute("fluid-src", material.sourceUrl);
        }

        let captured = null;
        let refused = false;
        const view = dokkument.defaultView;
        const errorListener = event => {
            captured = event.error ?? event.message;
        };
        const refusalListener = () => {
            refused = true;
        };
        view?.addEventListener("error", errorListener);
        dokkument.addEventListener?.("securitypolicyviolation", refusalListener);
        try {
            fluid.swapInjectedNode(dokkument, existing, fresh);
        } finally {
            // A script which failed before reaching its end leaves the interceptor of its SFC armed
            if (injRec.sfcLayer) {
                fluid.endSFCScript();
            }
            view?.removeEventListener("error", errorListener);
            dokkument.removeEventListener?.("securitypolicyviolation", refusalListener);
        }

        if (view && !refused && captured === null) {
            togo = true;
        } else {
            togo = fluid.unavailable({
                message: `Failure evaluating script at ${material.sourceUrl}` + (!view ? " - its document has no window in which to run it" :
                    refused ? " - refused by the document's content security policy" : ""),
                cause: captured
            });
        }
        return togo;
    };

    /**
     * Wait for a stylesheet link to finish loading.
     * @param {HTMLLinkElement} link - A link element which has just been connected or had its href changed.
     * @param {String} url - The resolved URL, for error reporting.
     * @return {Promise<Boolean|Unavailable>} Resolves to `true` on load, or an unavailable value on failure. Never rejects.
     */
    fluid.awaitLinkLoad = function (link, url) {
        return new Promise(resolve => {
            const done = outcome => {
                link.removeEventListener("load", onLoad);
                link.removeEventListener("error", onError);
                resolve(outcome);
            };
            const onLoad = () => done(true);
            const onError = () => done(fluid.unavailable({message: `Failure loading stylesheet at ${url}`}));
            link.addEventListener("load", onLoad);
            link.addEventListener("error", onError);
        });
    };

    fluid.scriptInjectionStyles = {
        literal: {
            prepare: (injRec, dokkument, url) => ({text: injRec.text, sourceUrl: url}),
            apply: fluid.applyScriptInjection
        },
        link: {
            prepare: (injRec, dokkument) => {
                const resolved = fluid.module.resolveRelativePath(dokkument.location, injRec.url);
                // A script for the browser alone which the host does not evaluate needs no text
                return injRec.client && !fluid.hostEvaluatesClientScripts() ? {text: null, sourceUrl: resolved} :
                    fluid.fetchInjectionText(resolved).then(text => ({text, sourceUrl: resolved}));
            },
            apply: fluid.applyScriptInjection
        }
    };

    /**
     * The comment appended to the text of a style injected from a Single File Component, naming its source to the
     * browser's debugger. An output document is to be published, and so does not reveal the location of the SFC's
     * source. Overridden in server-support.js so that a document rendered on the server names it relative to itself
     * rather than by its location on the machine which rendered it - FLUID-7037
     * @param {Document} dokkument - The document into which the style is injected
     * @param {String} url - The absolute URL of the Single File Component holding the style
     * @return {String} The comment, or an empty string if none is to be written
     */
    fluid.styleSourceComment = function (dokkument, url) {
        return fluid.isOutputDocument(dokkument) ? "" : `\n/*# sourceURL=${url}*/`;
    };

    // CSS nodes are live - a <style> re-parses on any change to its text and a <link> re-fetches on any change to its href -
    // so an existing node of the right kind is updated in place rather than replaced
    fluid.cssInjectionStyles = {
        literal: {
            apply: ({dokkument, injRec, url}, existing) => {
                const text = injRec.text + fluid.styleSourceComment(dokkument, url);
                if (existing?.localName === "style") {
                    existing.textContent = text;
                } else {
                    const fresh = dokkument.createElement("style");
                    fresh.textContent = text;
                    fresh.id = injRec.nodeId;
                    fluid.swapInjectedNode(dokkument, existing, fresh);
                }
                return true;
            }
        },
        link: {
            apply: ({dokkument, injRec}, existing) => {
                const resolved = fluid.module.resolveRelativePath(fluid.documentLocation(dokkument), injRec.url);
                if (existing?.localName === "link") {
                    if (existing.href === resolved && existing.sheet) {
                        return true; // Unchanged and already loaded - no load event would fire
                    }
                    const loaded = fluid.awaitLinkLoad(existing, resolved);
                    existing.href = resolved;
                    return loaded;
                } else {
                    const fresh = dokkument.createElement("link");
                    fresh.rel = "stylesheet";
                    fresh.href = resolved;
                    fresh.id = injRec.nodeId;
                    const loaded = fluid.awaitLinkLoad(fresh, resolved); // Listen before connecting
                    fresh.href = resolved;
                    fluid.swapInjectedNode(dokkument, existing, fresh);
                    return loaded;
                }
                return true;
            }
        }
    };

    // The SVG namespace, in which the hosts of injected symbols are created
    fluid.svgNamespace = "http://www.w3.org/2000/svg";

    // The id of the single hidden <svg> element in a document's body holding the symbols injected for every Single File
    // Component - see fluid.symbolsInjectionStyles. It matches the pattern of fluid.isInjectedNode, so that a rendering
    // of the body leaves it alone
    fluid.symbolsHostId = "fl-symbols-host";

    /**
     * Find, or else create, the hidden `<svg>` element in a document's body which hosts the symbols injected for Single
     * File Components. The symbols are held in the body rather than the head, since an HTML parser reading a document
     * written with them would move them there anyway.
     * @param {Document} dokkument - The document
     * @return {Element} The host element
     */
    fluid.symbolsHost = function (dokkument) {
        let host = dokkument.getElementById(fluid.symbolsHostId);
        if (!host) {
            host = dokkument.createElementNS(fluid.svgNamespace, "svg");
            host.setAttribute("id", fluid.symbolsHostId);
            host.setAttribute("aria-hidden", "true");
            host.setAttribute("style", "position: absolute; width: 0; height: 0; overflow: hidden");
            host.flInjected = true;
            dokkument.body.prepend(host);
        }
        return host;
    };

    /**
     * Parse the markup of a `<symbols>` block into nodes in the SVG namespace. It is parsed within an `<svg>` element, as
     * it would be in a document, rather than as the `innerHTML` of an SVG element, which not every DOM parses as SVG -
     * linkedom, under which a page is rendered statically, parses it as HTML, so that a self-closing element such as
     * `<path d="..."/>` is left open and swallows the elements following it, which then don't render
     * @param {Document} dokkument - The document into which the symbols are injected
     * @param {String} text - The markup
     * @return {Node[]} The nodes parsed from it
     */
    fluid.parseSymbols = function (dokkument, text) {
        const holder = dokkument.createElement("div");
        holder.innerHTML = `<svg xmlns="${fluid.svgNamespace}">${text}</svg>`;
        return [...holder.firstElementChild.childNodes];
    };

    // The symbols of a Single File Component are injected as a <defs> element holding the markup of its <symbols> block,
    // within the shared host - see fluid.symbolsHost. Since symbols are inert, an existing <defs> is updated in place,
    // and any <use> referring to them updates live
    fluid.symbolsInjectionStyles = {
        literal: {
            apply: ({dokkument, injRec}, existing) => {
                if (existing?.localName === "defs") {
                    existing.replaceChildren(...fluid.parseSymbols(dokkument, injRec.text));
                } else {
                    const fresh = dokkument.createElementNS(fluid.svgNamespace, "defs");
                    fresh.setAttribute("id", injRec.nodeId);
                    fresh.append(...fluid.parseSymbols(dokkument, injRec.text));
                    fresh.flInjected = true;
                    if (existing) {
                        existing.replaceWith(fresh);
                    } else {
                        fluid.symbolsHost(dokkument).appendChild(fresh);
                    }
                }
                return true;
            }
        }
    };

    /**
     * Select the injection styles appropriate for an injection record's variety
     * @param {InjectRecord} injRec - The injection record
     * @param {Document} dokkument - The document into which it is injected
     * @return {Object<String, InjectionStyle>} The injection styles, keyed by `literal` and `link`
     */
    fluid.injectionStylesForRecord = function (injRec, dokkument) {
        return injRec.variety === "script" ? fluid.scriptInjectionStylesFor(dokkument) :
            injRec.variety === "symbols" ? fluid.symbolsInjectionStyles : fluid.cssInjectionStyles;
    };

    /**
     * Load phase: acquire the material for an injection without touching the document or executing anything. Styles
     * without a `prepare` method need no material.
     * @param {DocInjectionRecord} docInjRec - The decoded injection payload.
     * @return {Promise<DocInjectionRecord>} A promise for the payload augmented with its `material`.
     */
    fluid.prepareSFCElement = function (docInjRec) {
        const {dokkument, injStyle, injRec, url} = docInjRec;
        const material = injStyle.prepare ? injStyle.prepare(injRec, dokkument, url) : undefined;
        return Promise.resolve(material).then(material => ({...docInjRec, material}));
    };

    /**
     * Commit phase: apply a prepared injection to the document through its injection style, which owns the lifecycle of
     * its node.
     * @param {DocInjectionRecord} docInjRec - A payload as resolved by `fluid.prepareSFCElement`.
     * @return {Boolean|Unavailable} `true` if the injection completed, otherwise an unavailable value describing the failure.
     */
    fluid.doInjectSFCElement = function (docInjRec) {
        const existing = docInjRec.dokkument.getElementById(docInjRec.injRec.nodeId);
        return docInjRec.injStyle.apply(docInjRec, existing);
    };

    /**
     * @typedef {Object} InjectRecord
     * @property {String} nodeId - The unique identifier for the DOM node to be injected.
     * @property {String} variety - The type of injection, either "script", "style" or "symbols".
     * @property {String} [url] - A resolved URL for the script or style source.
     * @property {String} [text] - The inline script or style content with a source map comment.
     * @property {String} [scope] - For a "script" its injection scope style
     * @property {String} [sfcLayer] - For an inline "script", the name of the layer defined by its SFC, whose definition
     * is augmented whilst the script is evaluated - see `fluid.beginSFCScript`
     * @property {Boolean} [sfcTemplate] - For an inline "script", `true` if its SFC has a `<template>` block
     * @property {Boolean} [client] - For a "script" with a `url`, `true` if it bears `fluid-client`, marking it as
     * payload for the browser alone, e.g. a widget library, which the server records but does not evaluate
     */

    /**
     * Determine whether a DOM node was injected into its document for a Single File Component, e.g. its style. Such
     * nodes are ignored when reconciling an element's children with a template, e.g. when a component renders the
     * document's head - see `fluid.patchChildren`. A node held in a document loaded from markup, e.g. one written by
     * an earlier rendering, is recognised by its id.
     * @param {Node} node - The node to be tested
     * @return {Boolean} `true` if the node was injected
     */
    fluid.isInjectedNode = function (node) {
        return !!node.flInjected || node.nodeType === 1 /* Node.ELEMENT_NODE */ && /^fl-(script|style|symbols)-/.test(node.id);
    };

    /**
     * Classify a script element of a document by its role, e.g. so that a writer may decide which to keep:
     * - "framework" - a script booting Infusion itself, bearing `fluid-hydrated`, e.g. `fluid-hydrated="%infusion-6"`
     * - "injection" - a script injected for a Single File Component, or an inert record of one in an output document
     * - "client" - a script which is payload for the browser, bearing `fluid-client`, e.g. one loading a widget library.
     *   Such a script is never evaluated by the server, whether it is in a booted document or one rendered by a template
     * - "page" - any other script
     * @param {Element} node - The script element
     * @return {String} The role of the script
     */
    fluid.classifyScriptNode = function (node) {
        return node.hasAttribute("fluid-hydrated") ? "framework" :
            fluid.isInjectedNode(node) || node.getAttribute("type") === fluid.inertScriptType ? "injection" :
                node.hasAttribute("fluid-client") ? "client" : "page";
    };

    // The type borne by inert records of the scripts of Single File Components injected into output documents, which
    // a client recognises so that it may make the document live again
    fluid.inertScriptType = "text/x-fluid-layer";

    fluid.clearInjRec = function (dokkument, nodeId) {
        dokkument.getElementById(nodeId)?.remove();
    };

    /**
     * Resolves a given URL to an absolute URL. If the URL already has a protocol, it is returned as is.
     * Otherwise, it is resolved relative to the current document's location, taking into account relative paths.
     *
     * @param {Document} dokkument - The document relative to which to compute paths.
     * @param {String} url - The URL to resolve.
     * @return {String} The absolute URL.
     */
    fluid.toAbsoluteUrl = (dokkument, url) => /^\w+:\/\//.test(url) ? url : new URL(url, fluid.documentLocation(dokkument).href).href;

    /**
     * @typedef {Object} DocInjectionRecord
     * @property {Document} dokkument - The document object used for injection.
     * @property {InjectionStyle} injStyle - The injection style object - a member of fluid.xxxxInjectionStyles
     * @property {InjectRecord} injRec - The injection record for the SFC element.
     * @property {String} url - The URL of the SFC, used for debugging and error reporting.
     */

    fluid.diffFields = function (rec1, rec2, fields) {
        return fields.every(field => rec1[field] === rec2[field]);
    };

    // The fields of injection records which, if any differ, cause a record to be injected afresh. An inline script of an
    // SFC which gains or loses its <template> block is evaluated afresh, so that the definition of its layer is
    // augmented to match - see fluid.beginSFCScript
    fluid.injRecDiffFields = ["url", "text", "sfcTemplate"];

    /**
     * Decode an injection record into a payload for injection if it differs from the record previously injected under its
     * node id. No DOM changes are made here - any existing node is replaced during the commit phase.
     * @param {Document} dokkument - The document into which the element will be injected.
     * @param {InjectRecord} injRec - The record containing either the URL or inline content for the SFC element.
     * @param {String} url - The URL of the overall SFC, used for debugging and error reporting.
     * @param {Object<String, InjectRecord>} oldInjRecs - A map of existing injection records, keyed by node ID.
     * @param {Object<String, InjectionStyle>} injStyles - A map of injection styles, keyed by "literal" or "link".
     * @return {DocInjectionRecord|null} - A DocInjectionRecord payload for injection, or `null` if no update is needed.
     */
    fluid.decodeInjectSFCElement = function (dokkument, injRec, url, oldInjRecs, injStyles) {
        const nodeId = injRec.nodeId;
        const existing = oldInjRecs[nodeId];
        const shouldInject = !existing || !fluid.diffFields(existing, injRec, fluid.injRecDiffFields);

        if (shouldInject) {
            // Note that an empty block such as <style></style> has empty text but is still literal
            const injStyleKey = injRec.url ? "link" : "literal";
            const injStyle = injStyles[injStyleKey];
            return {dokkument, injStyle, injRec, url};
        } else {
            return null;
        }
    };

    /**
     * Determines whether a given path is absolute.
     *
     * Strategy: Matches paths that either start with a forward slash (Unix-style absolute paths)
     * or begin with a lowercase URI scheme followed by "://".
     *
     * @param {String} path - The path to evaluate.
     * @return {Boolean} True if the path begins with "/" or matches a URI scheme, otherwise false.
     */
    fluid.isAbsolutePath = function (path) {
        return /^(?:\/|[a-z]+:\/\/)/.test(path);
    };

    /**
     * Removes a trailing slash from the end of a path string, if present.
     *
     * @param {String} path - The input path string to process.
     * @return {String} The path string without a trailing slash, or the original path if no trailing slash is present.
     */
    fluid.deSlash = function (path) {
        return path.endsWith("/") ? path.slice(0, -1) : path;
    };

    // TODO: Destroying the nodes should also deregister the module - global Giladism
    /**
     * Acquires all `<fluid-module>` elements within the given DOM root and populates the fluid module registry.
     * Each `<fluid-module>` element must have an `id` and a `src` attribute. The `src` is normalized to ensure it does not end with a "/".
     * It may also have a `modules` attribute, naming a module map, relative to the module's directory, which locates the
     * modules it depends upon - see `fluid.module.registerMap`. A page declares in this way the module which holds it,
     * e.g. `<fluid-module id="my-project" src="../" modules="fluid-modules.json">`.
     *
     * @param {Document} dokkument - The document for/from which the module should be registered
     * @param {VNode|Element} root - The root DOM element to search for `<fluid-module>` elements.
     * @return {Object<String, Object>} An array of objects representing the acquired `<fluid-module>` nodes.
     */
    fluid.acquireModules = function (dokkument, root) {
        const moduleNodes = fluid.querySelectorAll(root, "fluid-module");
        // The roots of modules overridden by a page in development, recorded by FluidBoot.js from moduleOverrides.json5
        const overrides = globalThis.fluidModuleOverrides || {};
        const entries = moduleNodes.map(node => {
            const id = node.attrs.id;
            const rawSrc = overrides[id] || node.attrs.src;
            const origSrc = fluid.deSlash(rawSrc);
            const abs = fluid.isAbsolutePath(origSrc);
            const src = abs ? origSrc : fluid.deSlash(new URL(origSrc, dokkument.location.href).href);
            fluid.module.register(id, src, origSrc, abs);
            // The module's map of the modules it depends upon, relative to its directory - see fluid.module.registerMap
            const mapUrl = node.attrs.modules ? new URL(node.attrs.modules, src + "/").href : undefined;
            return [id, {node, path: src, mapUrl}];
        });
        return Object.fromEntries(entries);
    };

    /**
     * Extracts the layer name from a given file path.
     *
     * This function matches the last segment of the file path (excluding the file extension), and decodes it as
     * `fluid.fileStemToLayerName` does - each `-` becomes `.`, and each `--` becomes `-`.
     *
     * @param {String} path - The file path to extract the layer name from.
     * @return {String} The extracted layer name, or an empty string if no match is found.
     */
    fluid.pathToLayerName = function (path) {
        const match = path.match(/\/([^/]+)\.[^/.]+$/);
        return match ? fluid.fileStemToLayerName(match[1]) : "";
    };

    /**
     * Acquires all `<fluid-import>` elements within the given DOM root and registers them in the `fluid.importMap`.
     * Each `<fluid-import>` element has a `src` attribute, resolved to an absolute URL, and may have a `layer` attribute
     * naming the layer it defines, which is otherwise derived from the file's name. Each Single File Component (SFC) is
     * loaded only once its layer is demanded - or at once, if its element bears `eager`, e.g. a layer which a palette
     * offers, which can be listed only once it is defined.
     *
     * @param {Document} dokkument - The document object into which any injection directives will be injected
     * @param {VNode|Element} root - The root element to search for `<fluid-import>` elements.
     * @return {Array<Object>} An array of objects representing the acquired `<fluid-import>` nodes, including their layer names and URLs.
     */
    fluid.docToImportMap = function (dokkument, root) {
        const importMap = {};
        const importNodes = fluid.querySelectorAll(root, "fluid-import");
        importNodes.forEach(node => {
            // A relative path is relative to the document, and is resolved so that the paths within the imported SFC,
            // which are relative to the SFC, can be resolved in turn - see fluid.resolveSFCPath
            const path = fluid.resolveSFCPath(fluid.documentLocation(dokkument)?.href, node.attrs.src);
            const layerName = node.attrs.layer || fluid.pathToLayerName(path);
            if (!layerName) {
                // TODO: Feed this back to any UI editing the document
                fluid.log(fluid.logLevel.FAIL, "Error in document structure: couldn't determine layer name from import ", node);
            } else {
                importMap[layerName] = {path, node};
            }
        });
        // Each file is loaded, and injected into the document, only once its layer is demanded - see fluid.loadImport -
        // unless its import bears `eager`, e.g. one of the layers offered by a palette, which must be defined to be listed
        fluid.loadImportMap(importMap, dokkument);
        Object.entries(importMap).filter(([, {node}]) => node.attrs.eager !== undefined)
            .forEach(([layerName]) => fluid.subscribeDocToInjections(layerName, dokkument));

        return importMap;
    };

    /**
     * Acquire the Single File Components held inline in a document, each in a `<fluid-sfc layer="...">` element, as the
     * text of the `<template>` element which is its child, e.g.
     *     <fluid-sfc layer="my.counter"><template>
     *         <script>fluid.def("my.counter", {...});</script>
     *         <template><div>@{count}</div></template>
     *         <style>...</style>
     *     </template></fluid-sfc>
     * This is the transport for a page which must be a single file, e.g. a document of social.wiki, which may have no
     * companion files to import. The outer `<template>` holds the SFC inert: its scripts are not run nor its styles
     * applied as the page is parsed, and the `</script>` its text contains, which would end a `<script>` holding it as
     * text, is harmless. The SFC is then loaded just as one imported by `<fluid-import>`, its injections bound into the
     * document at once, as for an import bearing `eager`. The element is left in the document, so that a page serialised
     * from its live DOM still holds its source.
     * Since the SFC is read through the browser's parser, its markup is normalised as any HTML is - e.g. the names of
     * attributes are folded to lower case.
     * @param {Document} dokkument - The document holding the elements, into which their SFCs' injections are bound
     * @return {String[]} The names of the layers whose SFCs were acquired
     */
    fluid.acquireInlineSFCs = function (dokkument) {
        const elements = [...dokkument.querySelectorAll("fluid-sfc")];
        const url = fluid.documentLocation(dokkument)?.href;
        return elements.map(element => {
            const layerName = element.getAttribute("layer");
            const template = [...element.children].find(child => child.tagName === "TEMPLATE");
            let togo = null;
            if (!layerName || !template) {
                fluid.log(fluid.logLevel.FAIL, "Error in document structure: a <fluid-sfc> needs a layer attribute and " +
                    "a <template> child holding its SFC: ", element);
            } else {
                fluid.loadSFCText(layerName, template.innerHTML, url);
                fluid.subscribeDocToInjections(layerName, dokkument);
                togo = layerName;
            }
            return togo;
        }).filter(layerName => layerName !== null);
    };

    /**
     * Removes a specific element from an array, if it exists.
     * This function searches for the element in the array, and if found,
     * removes it by modifying the array in place.
     *
     * @param {Array} [array] - The array from which the element should be removed.
     * @param {any} element - The element to remove from the array.
     */
    fluid.removeArrayElement = function (array, element) {
        if (array) {
            const index = array.indexOf(element);
            if (index !== -1) {
                array.splice(index, 1);
            }
        }
    };

    // Currently only called from activateTemplate
    // acquireModules and acquireImports called separately from root document onload
    /**
     * Processes and removes all `<fluid-url-base>` and `<fluid-import>` directive nodes from the given root.
     * This function ensures that these directive nodes are not rendered in the final DOM output, if the root was a template
     * @param {Document} dokkument - The document object into which any injection directives will be injected
     * @param {VNode} root - The template element to process.
     */
    fluid.acquireLoadDirectives = function (dokkument, root) {
        // Remove directive nodes from template since no use in them rendering
        const removeAll = recs => fluid.each(recs, rec => fluid.removeArrayElement(rec.node.parentNode, rec.node));
        removeAll(fluid.acquireModules(dokkument, root));
        removeAll(fluid.docToImportMap(dokkument, root));
    };

    /**
     * Find the top-level blocks of a Single File Component with a given tag - e.g. its `<script>` blocks, but not any
     * `<script>` element within its `<template>`, which is markup to be rendered
     * @param {VNode} vTree - The virtual DOM tree representing the Single File Component
     * @param {String} tag - The tag of the blocks
     * @return {VNode[]} The blocks, in document order
     */
    fluid.sfcBlocks = function (vTree, tag) {
        return vTree.children.filter(child => child.tag === tag);
    };

    /**
     * Resolve a path written in a Single File Component, e.g. the `src` of a `<script>`, `<style>` or `<fluid-import>`
     * block. A path beginning with a module reference `%module/`, or which is absolute, is returned unchanged, to be
     * resolved once it is used - see `fluid.module.resolveRelativePath`. Any other path is relative to the SFC itself,
     * and is resolved against its URL, so that a set of SFCs and the files they refer to may be moved together, e.g. by
     * copying them into another project.
     * @param {String} [sfcUrl] - The absolute URL of the SFC. If it is not supplied, the path is returned unchanged
     * @param {String} path - The path to be resolved
     * @return {String} The resolved path
     */
    fluid.resolveSFCPath = function (sfcUrl, path) {
        return sfcUrl && !path.startsWith("%") && !fluid.isAbsolutePath(path) ? new URL(path, sfcUrl).href : path;
    };

    /**
     * Collect the imports declared by the top-level `<fluid-import src="..." [layer="..."]>` blocks of a Single File
     * Component, whose paths are resolved by `fluid.resolveSFCPath`. As for a `<fluid-import>` in a document, the
     * layer name defaults to the name of the imported file - see `fluid.pathToLayerName`.
     * @param {VNode} vTree - The parsed SFC
     * @param {String} [sfcUrl] - The absolute URL of the SFC
     * @return {Object<String, Object>} An import map, suitable for `fluid.loadImportMap`, keyed by layer name
     */
    fluid.sfcImportMap = function (vTree, sfcUrl) {
        const importMap = {};
        fluid.sfcBlocks(vTree, "fluid-import").forEach(node => {
            const path = fluid.resolveSFCPath(sfcUrl, node.attrs.src);
            const layerName = node.attrs.layer || fluid.pathToLayerName(path);
            if (!layerName) {
                fluid.log(fluid.logLevel.FAIL, "Error in SFC structure: couldn't determine layer name from import ", node);
            } else if (!fluid.importMap[layerName]) {
                importMap[layerName] = {path, node};
            }
        });
        return importMap;
    };

    /**
     * Read verbatim the markup held within a top-level block of a Single File Component, e.g. its `<symbols>` block,
     * whose SVG content would not survive conversion through the HTML template parser's tree
     * @param {String} text - The text of the SFC
     * @param {VNode} node - The parsed block, bearing the `start` and `end` offsets of its tags in `text`
     * @return {String} The markup between the block's opening and closing tags, trimmed
     */
    fluid.sfcBlockInnerText = function (text, node) {
        const from = text.indexOf(">", node.start) + 1;
        const to = text.lastIndexOf("</", node.end);
        return text.slice(from, to).trim();
    };

    /**
     * Describe the error of a Single File Component which defines its view's template twice - both as a `<template>`
     * block and as `view.$component.template` in the definition of its own layer, which the block would be written
     * over, silently discarding it - see `fluid.sfcAugmentDef`
     * @param {String} layerName - The name of the layer defined by the SFC
     * @return {String} The description of the error
     */
    fluid.sfcTemplateConflictMessage = layerName => `Error in SFC for ${layerName}: Its layer defines `
        + "view.$component.template, but the SFC also has a <template> block, which would replace it - remove one or "
        + "the other. A template which is computed, e.g. by \"$compute:...\", should be held in view.$component.template, "
        + "with no <template> block";

    /**
     * The provenance of a Single File Component, recorded in a top-level `<provenance>` block holding an element for
     * each of its fields, e.g. by an AI integration recording how the layer it defines was generated. The block takes
     * no part in defining the layer, and is carried through verbatim with the rest of the SFC's text.
     * @typedef {Object} SFCProvenance
     * @property {String} [model] - The id of the AI model which generated the SFC
     * @property {String} [prompt] - The user's prompt from which it was generated
     * @property {String} [datestamp] - The ISO date at which it was generated
     */

    // The fields of an SFC's provenance, in the order in which they are written
    fluid.sfcProvenanceFields = ["model", "prompt", "datestamp"];

    /**
     * Escape text for inclusion as the text content of an HTML element
     * @param {String} text - The text to be escaped
     * @return {String} The escaped text
     */
    fluid.encodeHtmlText = text => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

    /**
     * Find the top-level `<provenance>` blocks of a Single File Component
     * @param {VNode} vTree - The virtual DOM tree representing the Single File Component
     * @return {VNode[]} The blocks, in document order
     */
    fluid.sfcProvenanceNodes = vTree => vTree.children.filter(child => child.tag === "provenance");

    /**
     * Read the provenance recorded in the text of a Single File Component
     * @param {String} text - The text of the SFC
     * @return {SFCProvenance|null} The provenance recorded in its first `<provenance>` block, or `null` if it has none
     */
    fluid.readSFCProvenance = function (text) {
        const node = fluid.sfcProvenanceNodes(fluid.parseHTMLToTree(text))[0];
        return node ? fluid.provenanceFromNode(node) : null;
    };

    /**
     * Read the fields of provenance from a parsed `<provenance>` block
     * @param {VNode} node - The block
     * @return {SFCProvenance} The provenance it records
     */
    fluid.provenanceFromNode = function (node) {
        const togo = {};
        node.children.forEach(child => {
            if (fluid.sfcProvenanceFields.includes(child.tag)) {
                togo[child.tag] = child.children.map(textNode => textNode.text ?? "").join("");
            }
        });
        return togo;
    };

    /**
     * Render provenance as the markup of a `<provenance>` block. Fields whose values are absent are omitted.
     * @param {SFCProvenance} provenance - The provenance to be rendered
     * @return {String} The markup of the block, ending with a newline
     */
    fluid.renderProvenanceBlock = function (provenance) {
        const fields = fluid.sfcProvenanceFields.filter(field => typeof(provenance[field]) === "string")
            .map(field => `    <${field}>${fluid.encodeHtmlText(provenance[field])}</${field}>\n`);
        return "<provenance>\n" + fields.join("") + "</provenance>\n";
    };

    /**
     * Write provenance into the text of a Single File Component, as a `<provenance>` block at its end replacing any
     * which it already holds. Fields whose values are absent are omitted from the block.
     * @param {String} text - The text of the SFC
     * @param {SFCProvenance} provenance - The provenance to be written
     * @return {String} The text of the SFC holding the provenance
     */
    fluid.writeSFCProvenance = function (text, provenance) {
        const existing = fluid.sfcProvenanceNodes(fluid.parseHTMLToTree(text));
        // Remove existing blocks from the last, so that the offsets of earlier ones remain valid
        const stripped = existing.reduceRight((acc, node) => acc.slice(0, node.start) + acc.slice(node.end), text);
        return stripped.trimEnd() + "\n\n" + fluid.renderProvenanceBlock(provenance);
    };

    // Matches a `<provenance>` block held in line comments, as written by fluid.writeJSProvenance
    fluid.jsProvenancePattern = /^\/\/ <provenance>\n(?:\/\/.*\n)*?\/\/ <\/provenance>\n?/gm;

    /**
     * Read the provenance recorded in the text of a JavaScript layer, as a `<provenance>` block held in line comments
     * @param {String} text - The text of the layer
     * @return {SFCProvenance|null} The provenance recorded in its first such block, or `null` if it has none
     */
    fluid.readJSProvenance = function (text) {
        const match = text.match(fluid.jsProvenancePattern)?.[0];
        let togo = null;
        if (match) {
            const markup = match.split("\n").map(line => line.replace(/^\/\/ ?/, "")).join("\n");
            togo = fluid.readSFCProvenance(markup);
        }
        return togo;
    };

    /**
     * Write provenance into the text of a JavaScript layer, as a `<provenance>` block held in line comments at its end,
     * replacing any which it already holds - a JavaScript layer has no other place to hold it
     * @param {String} text - The text of the layer
     * @param {SFCProvenance} provenance - The provenance to be written
     * @return {String} The text of the layer holding the provenance
     */
    fluid.writeJSProvenance = function (text, provenance) {
        const stripped = text.replace(fluid.jsProvenancePattern, "");
        const block = fluid.renderProvenanceBlock(provenance).trimEnd().split("\n").map(line => "// " + line).join("\n");
        return stripped.trimEnd() + "\n\n" + block + "\n";
    };

    /**
     * Copy an object with a member written into it - an existing member is replaced where it stands, otherwise the
     * member is placed first or last among the object's keys
     * @param {Object} obj - The object
     * @param {String} key - The member's key
     * @param {Any} value - The member's value
     * @param {String} disposition - "first" or "last", where an absent member is placed
     * @return {Object} The copied object
     */
    fluid.withMember = function (obj, key, value, disposition) {
        let togo;
        if (Object.hasOwn(obj, key)) {
            togo = Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, k === key ? value : v]));
        } else if (disposition === "first") {
            togo = {[key]: value, ...obj};
        } else {
            togo = {...obj, [key]: value};
        }
        return togo;
    };

    /**
     * Copy an object with a value written at a path of keys - any intermediate objects are copied with the value written
     * into them, and absent ones are created
     * @param {Object} obj - The object
     * @param {String[]} segs - The path of keys
     * @param {Any} value - The value to be written
     * @param {String} disposition - "first" or "last", where an absent member is placed
     * @return {Object} The copied object
     */
    fluid.withMemberPath = function (obj, segs, value, disposition) {
        const [key, ...rest] = segs;
        const existing = obj[key];
        let newValue;
        if (rest.length === 0) {
            newValue = value;
        } else if (fluid.isPlainObject(existing, true)) {
            newValue = fluid.withMemberPath(existing, rest, value, disposition);
        } else if (existing !== undefined) {
            fluid.fail(`Cannot write path ${segs.join(".")} into non-object value `, existing);
        } else {
            newValue = rest.reduceRight((acc, seg) => ({[seg]: acc}), value);
        }
        return fluid.withMember(obj, key, newValue, disposition);
    };

    /**
     * Augment the definition of the layer defined by a Single File Component, as its script supplies it to `fluid.def`,
     * with what the SFC implies:
     * - the view's template refers to the SFC's `<template>` block in the template store, unless the view is partial
     * - if the view has no layers, it is given one resolving its template
     * - the tag layer `fluid.sfcLayer` is placed first, where it is weakest, among the layer's own layers
     * @param {Object} def - The definition of the layer, as supplied to `fluid.def`
     * @param {String} layerName - The name of the layer
     * @param {Boolean} hasTemplate - `true` if the SFC has a `<template>` block
     * @return {Object|Unavailable} The augmented definition, or an unavailable value if the SFC defines its view's
     * template twice, both as a `<template>` block and as `view.$component.template` - unless its view is partial,
     * whose `<template>` block is found elsewhere
     */
    fluid.sfcAugmentDef = function (def, layerName, hasTemplate) {
        const viewLayersPath = ["view", "$component", "$layers"];
        const oldLayers = def.$layers;
        const oldViewLayers = fluid.get(def, viewLayersPath);
        const partial = fluid.makeArray(oldViewLayers).includes("fluid.partialViewComponent");
        let togo;
        if (hasTemplate && !partial && fluid.get(def, ["view", "$component", "template"]) !== undefined) {
            togo = fluid.unavailable(fluid.sfcTemplateConflictMessage(layerName));
        } else {
            togo = def;
            if (hasTemplate && !partial) {
                togo = fluid.withMemberPath(togo, ["view", "$component", "template"], {sfcLayer: layerName}, "last");
            }
            if (!oldViewLayers && (hasTemplate || !oldLayers)) {
                const addLayers = hasTemplate ? ["fluid.sfcTemplateViewComponent"] : ["fluid.templateViewComponent"];
                togo = fluid.withMemberPath(togo, viewLayersPath, addLayers, "first");
            }
            if (!oldLayers) {
                togo = fluid.withMember(togo, "$layers", ["fluid.sfcLayer", "fluid.component"], "first");
            } else if (!fluid.makeArray(oldLayers).includes("fluid.sfcLayer")) {
                togo = fluid.withMember(togo, "$layers", ["fluid.sfcLayer", ...fluid.makeArray(oldLayers)], "first");
            }
        }
        return togo;
    };

    /**
     * Describe the error of a Single File Component whose scripts do not define the layer it is named for
     * @param {String} layerName - The name of the layer the SFC should define
     * @param {String[]} found - The names of the layers its scripts define instead
     * @return {String} The description of the error
     */
    fluid.sfcMissingDefMessage = (layerName, found) =>
        `Error in SFC: Expected definition for layer ${layerName} but found ${found.join(", ")} instead`;

    /**
     * What is known of the definitions made by the inline scripts of a Single File Component as they were last evaluated
     * @typedef {Object} SFCScriptRecord
     * @property {String|null} ownNodeId - The node id of the script which defined the SFC's own layer, or `null` if
     * none has
     * @property {Set<String>} found - The names of the other layers its scripts defined, as they were last injected
     */

    /** @type {Object<String, SFCScriptRecord>} */
    fluid.sfcScriptRecords = Object.create(null);

    /**
     * Fetch, creating if necessary, the record of the definitions made by the inline scripts of a Single File Component
     * @param {String} layerName - The name of the layer defined by the SFC
     * @return {SFCScriptRecord} The record
     */
    fluid.sfcScriptRecord = function (layerName) {
        return fluid.sfcScriptRecords[layerName] ??= {ownNodeId: null, found: new Set()};
    };

    /**
     * Called by an inline script of a Single File Component as it begins to run - see `fluid.wrapScriptSource`. Until
     * `fluid.endSFCScript` is called, the definition of the SFC's own layer is augmented by `fluid.sfcAugmentDef` as it
     * is supplied to `fluid.def`, and the definition of any layer is noted in the SFC's `SFCScriptRecord`.
     * @param {String} layerName - The name of the layer defined by the SFC
     * @param {String} nodeId - The node id of the script
     * @param {Boolean} hasTemplate - `true` if the SFC has a `<template>` block
     */
    fluid.beginSFCScript = function (layerName, nodeId, hasTemplate) {
        const record = fluid.sfcScriptRecord(layerName);
        fluid.defInterceptors = {
            "*": (layer, defName) => {
                let togo = layer;
                if (defName === layerName) {
                    record.ownNodeId = nodeId;
                    togo = fluid.sfcAugmentDef(layer, layerName, hasTemplate);
                } else {
                    record.found.add(defName);
                }
                return togo;
            }
        };
    };

    /**
     * Called by an inline script of a Single File Component as it finishes running, and by its injector in case it did
     * not - disarms the interceptor armed by `fluid.beginSFCScript`
     */
    fluid.endSFCScript = function () {
        fluid.defInterceptors = null;
    };

    /**
     * Evaluate the inline scripts of a Single File Component without registering anything they define, capturing the
     * definitions they supply to `fluid.def`, with that of the SFC's own layer augmented by `fluid.sfcAugmentDef` - e.g.
     * so that an SFC may be checked before it is registered. Any other effect of the scripts' top-level code, e.g. on a
     * global, does take place.
     * @param {VNode} vTree - The virtual DOM tree representing the Single File Component
     * @param {String} layerName - The name of the layer defined by the SFC
     * @return {Object<String, Object>|Unavailable} The definitions keyed by layer name, or an unavailable value if the
     * scripts could not be evaluated
     */
    fluid.sfcDryRunDefs = function (vTree, layerName) {
        const hasTemplate = fluid.sfcBlocks(vTree, "template").length > 0;
        const texts = fluid.sfcBlocks(vTree, "script").filter(node => !node.attrs?.src).map(node => node.children[0]?.text ?? "");
        const defs = {};
        const def = fluid.def;
        fluid.def = (defName, layer) => {
            let togo;
            if (layer === undefined) {
                togo = def(defName);
            } else {
                defs[defName] = defName === layerName ? fluid.sfcAugmentDef(layer, layerName, hasTemplate) : layer;
            }
            return togo;
        };
        let togo;
        try {
            texts.forEach(text => new Function(text).call(fluid.global));
            togo = defs;
        } catch (e) {
            togo = fluid.unavailable({message: `Error in SFC for ${layerName}: its script could not be evaluated - ${e.message}`, cause: e});
        } finally {
            fluid.def = def;
        }
        return togo;
    };

    /**
     * Processes a vTree to extract and prepare injection records for scripts and styles. Each inline script is injected
     * as written, and augments the definition of the SFC's own layer as it is evaluated - see `fluid.beginSFCScript`.
     * An SFC with no inline script is rejected at once, by defining its layer as unavailable - one whose scripts, once
     * evaluated, have not defined its layer is rejected by `fluid.subscribeDocToInjections`. Any `<template>` block is
     * stored in the template registry.
     *
     * @param {VNode} vTree - The virtual DOM tree representing the Single File Component (SFC).
     * @param {String} layerName - The name of the layer associated with the SFC.
     * @param {String} [text] - The text of the SFC from which `vTree` was parsed, from which the markup of any
     * `<symbols>` block is read verbatim. Without it, any such block is ignored.
     * @param {String} [sfcUrl] - The absolute URL of the SFC, against which relative `src` paths of its blocks are
     * resolved - see `fluid.resolveSFCPath`
     * @return {Object<String, InjectRecord>} A map of injection records keyed by node ID, empty if the SFC is rejected.
     */
    fluid.sfcToInjRecs = function (vTree, layerName, text, sfcUrl) {
        /** @type {Object<String, InjectRecord>} */
        const injRecs = {};
        const scriptNodes = fluid.sfcBlocks(vTree, "script");
        if (scriptNodes.length === 0) {
            fluid.def(layerName, fluid.unavailable(`Error in SFC: Expected definition for layer ${layerName} but no script node was found`));
        } else if (scriptNodes.every(scriptNode => scriptNode.attrs?.src)) {
            fluid.def(layerName, fluid.unavailable(fluid.sfcMissingDefMessage(layerName, [])));
        } else {
            /** @type {VNode} */
            const docTemplate = fluid.sfcBlocks(vTree, "template")[0];
            if (docTemplate) {
                fluid.writeParsedTemplate(layerName, docTemplate);
            }

            scriptNodes.forEach((scriptNode, index) => {
                const nodeId = `fl-script-${layerName}-${index}`;
                const src = scriptNode.attrs?.src;
                const injRec = src ?
                    {url: fluid.resolveSFCPath(sfcUrl, src), scope: scriptNode.attrs["data-fl-scope"],
                        client: scriptNode.attrs["fluid-client"] !== undefined} :
                    {text: scriptNode.children[0]?.text ?? "", sfcLayer: layerName, sfcTemplate: !!docTemplate};
                injRec.nodeId = nodeId;
                injRec.variety = "script";
                injRecs[nodeId] = injRec;
            });

            const styleNodes = fluid.sfcBlocks(vTree, "style");
            styleNodes.forEach((styleNode, index) => {
                const nodeId = `fl-style-${layerName}-${index}`;
                const src = styleNode.attrs?.src;
                const injRec = src ?
                    {url: fluid.resolveSFCPath(sfcUrl, src)} :
                    {text: styleNode.children[0]?.text ?? ""};
                injRec.nodeId = nodeId;
                injRec.variety = "style";
                injRecs[nodeId] = injRec;
            });

            if (text !== undefined) {
                fluid.sfcBlocks(vTree, "symbols").forEach((symbolsNode, index) => {
                    const nodeId = `fl-symbols-${layerName}-${index}`;
                    injRecs[nodeId] = {
                        text: fluid.sfcBlockInnerText(text, symbolsNode),
                        nodeId,
                        variety: "symbols"
                    };
                });
            }
        }
        return injRecs;
    };

    /**
     * Record in the layer history an edit to the text of an SFC which did not rewrite its layer's definition. The
     * layer's current value is recorded as both its old and new values, together with the SFC's old and new text.
     * @param {String} layerName - The name of the layer defined by the SFC
     * @param {String} oldText - The text of the SFC before the edit
     * @param {String} newText - The text of the SFC after the edit
     */
    fluid.pushSFCHistory = function (layerName, oldText, newText) {
        const layerValue = fluid.layerStore._value[layerName]?._value;
        if (layerValue) {
            fluid.history.push({type: "updateLayer", oldValue: layerValue, newValue: layerValue, layerName, oldText, newText});
        }
    };

    /**
     * Parses a Single File Component (SFC) from a given text signal and processes its content.
     * This function extracts the template, scripts, and styles from the SFC, evaluates the script
     * definitions, and constructs a component definition object. It also handles any trailing scripts
     * and injects them into the DOM with a source URL for debugging.
     *
     * @param {Object} rec - Record holding the SFC definition
     * @param {String} layerName - The name of the layer associated with the SFC.
     * @return {Effect<Object>} An effect that applies the parsed definition, including the template, CSS, and scripts.
     */
    fluid.parseSFC = function (rec, layerName) {
        let oldText;

        return fluid.cell.effect(text => {
            if (text === oldText) {
                fluid.log("Culling SFC injection effect since text has not changed");
                return;
            }
            fluid.log("**** Beginning to parse SFC for layer ", layerName);
            const previousText = oldText;
            oldText = text;
            const vTree = fluid.parseHTMLToTree(text);
            // Load any SFCs this one imports before its own script executes, so that their layers are known to be
            // forthcoming when it is instantiated
            // Declared on behalf of the document which declared this SFC's own import
            fluid.loadImportMap(fluid.sfcImportMap(vTree, rec.url), fluid.importMap[layerName]?.dokkument);
            // Declare its placeholders before its layer is defined, so that they are known before it is instantiated
            fluid.registerSFCPlaceholders(vTree, layerName, text);
            fluid.rejectPlaceholderWaiters(layerName);
            const injRecs = fluid.sfcToInjRecs(vTree, layerName, text, rec.url);
            // An edit which leaves the script defining our layer unchanged, e.g. to the template alone, will not
            // reinject it, and so will not reach fluid.writeLayer - record the edit in the history here instead
            const previousInjRecs = rec.injRecsSignal._value;
            const ownNodeId = fluid.sfcScriptRecords[layerName]?.ownNodeId;
            const previousOwn = ownNodeId && !fluid.isUnavailable(previousInjRecs) ? previousInjRecs?.[ownNodeId] : undefined;
            const own = ownNodeId ? injRecs[ownNodeId] : undefined;
            if (previousText !== undefined && previousOwn && own && fluid.diffFields(previousOwn, own, fluid.injRecDiffFields)) {
                fluid.pushSFCHistory(layerName, previousText, text);
            }
            rec.injRecsSignal.set(injRecs);
            rec.loadCompletion.set(true);
            fluid.log("**** SFC completion for layer ", layerName);

        }, [rec.textSignal], {name: `fluid.parseSFC effect for ${layerName}`});
    };

    /**
     * @typedef {Object} SFCRecord
     * @property {Signal} textSignal - A signal containing the SFC's text content or an "unavailable" placeholder.
     * @property {Signal} injRecsSignal - A signal containing the injection records for the SFC.
     * @property {Map<Document, Effect>} docInjectEffects - A map of document-specific injection effects.
     */

    /** @type {Object<String, SFCRecord>} */
    fluid.sfcStore = Object.create(null);

    // fluid.sfcStore also holds placeholder records for layers which have merely been asked about via fluid.readSFC -
    // this lists just those for which a load has begun, and may be read reactively to discover newly registered SFCs
    /** @type {Cell<String[]>} The names of all layers for which an SFC load has begun, in the order loads began */
    fluid.sfcLayerNames = fluid.cell([], {name: "Names of loading SFC layers"});

    /** @type {Object<String, Signal<VNode>>} */
    fluid.templateStore = Object.create(null);

    /**
     * @typedef {Object} DocLayerInjectionRec
     * @property {Signal<Boolean>} injectionsComplete - A signal with an available value if no injections are pending
     * @property {Signal<Array>} injRecsSignal - A signal holding an array of all pending injection actions
     */

    // Consumed in hydrate.js to determine when all injections are done
    /** @type {Map<Document, DocLayerInjectionRec>} */
    fluid.documentInjections = new Map();

    /**
     * Record the injection signal for a layer in the injection record of its document, so that the document's
     * `injectionsComplete` signal reflects it.
     * @param {Cell<Boolean>} injDone - The injection signal allocated by fluid.subscribeDocToInjections, tagged with its
     * `layerName` and `dokkument`
     */
    fluid.noteLayerInjectionInProgress = function (injDone) {
        const existing = fluid.documentInjections.get(injDone.dokkument);
        if (existing) {
            const existingRecs = [...existing.injRecsSignal._value];
            const existingLayerIndex = existingRecs.findIndex(rec => rec.layerName === injDone.layerName);
            if (existingLayerIndex !== -1) {
                existingRecs[existingLayerIndex] = injDone;
            } else {
                existingRecs.push(injDone);
            }
            existing.injRecsSignal.set(existingRecs);
        } else {
            /** @type {DocLayerInjectionRec} **/
            const rec = {
                injRecsSignal: fluid.cell([injDone], {name: `Document injections for ${fluid.documentLocation(injDone.dokkument)}`})
            };
            rec.injectionsComplete = fluid.cell(undefined, {name: `Injections complete for ${fluid.documentLocation(injDone.dokkument)}`})
                // Read each layer's injDone signal here, rather than returning a signal for them, which would itself be
                // an available value
                .computed( injRecs => fluid.processSignalArgs(injRecs).unavailable || true, [rec.injRecsSignal]);
            fluid.documentInjections.set(injDone.dokkument, rec);
        }
    };

    /**
     * Fetch the parsed `<template>` block of a Single File Component from the template store. The SFC's layer may be
     * defined before its template has been parsed - e.g. in a page written by a static build, whose markup holds the
     * SFC's script, which defines its layer as the page loads, before the SFC itself has been fetched - and its
     * template is then pending until it has been.
     * @param {String} layerName - The name of the layer defined by the SFC
     * @return {VNode|Unavailable} The parsed template, or an unavailable value if it is not yet parsed
     */
    fluid.fetchParsedTemplate = function (layerName) {
        if (!fluid.templateStore[layerName]) {
            fluid.templateStore[layerName] = fluid.cell(fluid.unavailable({message: `Template of SFC for ${layerName} is not yet loaded`,
                variety: "pending"}), {name: `template store for layer ${layerName}`});
            // An input of whatever the template renders - in the terms of fluid.cell.upstream
            fluid.templateStore[layerName].$traceInput = {kind: "template", layerName};
        }
        const template = fluid.templateStore[layerName].get();
        // A template awaited demands its SFC - in a hydrated document the SFC's layer is defined by the scripts in its
        // markup, and so is never demanded as a layer, but its template is parsed only from the SFC itself
        if (fluid.isUnavailable(template)) {
            fluid.loadImport(layerName);
        }
        return template;
    };

    /**
     * Stores a parsed template in the template store for a given layer name.
     * @param {String} layerName - The name of the layer to associate with the template.
     * @param {VNode} template - The parsed template to store.
     */
    fluid.writeParsedTemplate = function (layerName, template) {
        const existing = fluid.templateStore[layerName];
        if (existing) {
            existing.set(template);
        } else {
            fluid.templateStore[layerName] = fluid.cell(template, {name: `template store for layer ${layerName}`});
            fluid.templateStore[layerName].$traceInput = {kind: "template", layerName};
        }
    };

    /**
     * Retrieve a layer by its name from the layer store.
     * If the layer does not exist, returns an "unavailable" marker with an appropriate message and path.
     *
     * @param {String} layerName - The name of the layer to retrieve.
     * @return {SFCRecord} Record for the SFC layer
     */
    fluid.readSFC = function (layerName) {
        const rec = fluid.sfcStore[layerName];
        if (rec) {
            return rec;
        } else {
            const unavailable = fluid.unavailable(`SFC for ${layerName} is not available`);
            return fluid.sfcStore[layerName] = {
                textSignal: fluid.cell(unavailable, {name: `text signal for layer ${layerName}`}),
                injRecsSignal: fluid.cell(unavailable, {name: `injections signal for layer ${layerName}`}),
                /** @type {Map<Document, Effect>} **/
                docInjectEffects: new Map()
            };
        }
    };

    /**
     * @typedef {SFCRecord} LoadingSFCRecord
     * @property {String} url - The URL from which the SFC is loading
     * @property {Signal<String>} fetchSignal - A signal containing the fetched SFC content from the URL.
     * @property {Effect} parseEffect - An effect that registers the SFC's definition when the text signal updates.
     * @property {Effect} fetchEffect - An effect that updates the text signal with the fetched content.
     */

    /**
     * Ensure that a Single File Component (SFC) is loaded from a given URL. If it is not already loading, the load
     * effect will be initialised
     *
     * @param {String} layerName - The name of the layer associated with the SFC.
     * @param {String} url - The URL from which to fetch the SFC content.
     * @return {LoadingSFCRecord} The record tracking the SFC's load effects
     */
    fluid.loadSFC = function (layerName, url) {
        fluid.log("loadSFC for ", layerName);
        const rec = fluid.readSFC(layerName);
        if (!rec.parseEffect) {
            rec.loadCompletion = fluid.cell(fluid.unavailable(`SFC for ${layerName} is loading`, "pending"),
                {name: `load completion for SFC for layer ${layerName}`});
            rec.url = url;
            fluid.sfcLayerNames.set([...fluid.sfcLayerNames._value, layerName]);
            // Begun by fluid.loadImport, once the layer is demanded
            rec.fetchSignal = fluid.fetchText(url);
            rec.textSignal.computed(x => x, [rec.fetchSignal]);
            rec.parseEffect = fluid.parseSFC(rec, layerName);
        }
        return rec;
    };


    /**
     * @typedef {Object} SharedScriptClaim
     * @property {String} layerName - The layer whose SFC first claimed the script
     * @property {Promise} done - A promise which resolves once the claiming SFC's injections have been committed
     * @property {Function} resolve - Resolves `done`
     */

    /** @type {WeakMap<Document, Map<String, SharedScriptClaim>>} */
    fluid.sharedScriptClaims = new WeakMap();

    /**
     * Arrange that a script referred to by its `src` from several Single File Components, e.g. a library such as a
     * map widget, or a file of utilities and base layers shared by a family of SFCs, is executed only once in a
     * document. The first SFC whose injections reach the script claims it, and injects it. Any other SFC refers to the
     * script as resolved through `fluid.resolveSFCPath` and `fluid.module.resolvePath`, so a script referred to by
     * different relative paths is still recognised, and omits it - instead committing its own injections only once
     * those of the claiming SFC are committed, so that its scripts may rely on the shared one having executed.
     * @param {Document} dokkument - The document into which injections are being made
     * @param {String} layerName - The layer whose SFC's injections are being made
     * @param {DocInjectionRecord[]} docInjRecs - The injections to be made
     * @return {Object} Members `docInjRecs`, the injections which are to be made, `claimed`, the claims made by this
     * SFC, to be resolved once its injections are committed, and `awaited`, promises for those of other SFCs
     */
    fluid.claimSharedScripts = function (dokkument, layerName, docInjRecs) {
        let claims = fluid.sharedScriptClaims.get(dokkument);
        if (!claims) {
            claims = new Map();
            fluid.sharedScriptClaims.set(dokkument, claims);
        }
        const claimed = [], awaited = [];
        const togo = docInjRecs.filter(docInjRec => {
            const {injRec} = docInjRec;
            let keep = true;
            if (injRec.variety === "script" && injRec.url) {
                const key = fluid.module.resolvePath(injRec.url);
                let existing = claims.get(key);
                // A script already run from the document's markup, e.g. as written by a static build, has executed
                if (!existing && fluid.hostRunsMarkupScripts() && fluid.markupScriptFrom(dokkument, key)) {
                    existing = {layerName: null, done: Promise.resolve(), resolve: fluid.identity};
                    claims.set(key, existing);
                }
                if (existing && existing.layerName !== layerName) {
                    awaited.push(existing.done);
                    keep = false;
                } else if (!existing) {
                    let resolve;
                    const done = new Promise(resolveDone => resolve = resolveDone);
                    const claim = {layerName, done, resolve};
                    claims.set(key, claim);
                    claimed.push(claim);
                }
            }
            return keep;
        });
        return {docInjRecs: togo, claimed, awaited};
    };

    /**
     * Bind injections from the specified SFC layer to the supplied document.
     * @param {String} layerName - The name of the layer for which injections are to be bound
     * @param {Document} dokkument - The document object into which any injection directives will be injected
     * @return {Signal<Boolean>} - A signal which resolves to `true` when injections are resolved
     */
    fluid.subscribeDocToInjections = function (layerName, dokkument) {
        // Subscribing a document to a layer's injections demands the layer, whose file is loaded if it is imported
        fluid.loadImport(layerName);
        const rec = fluid.readSFC(layerName);
        // TODO: One day clear these out
        let docEffect = rec.docInjectEffects.get(dokkument);
        if (!docEffect) {
            /** @type {Object<String, InjectRecord>} **/
            let oldInjRecs = {};
            const injDone = fluid.cell(fluid.unavailable(`Injection in progress for layer ${layerName}`, "pending"), {name: `Injections for layer ${layerName}`});
            injDone.layerName = layerName;
            injDone.dokkument = dokkument;
            let adoptChecked = false;
            const newDocEffect = fluid.cell.effect(async function docInjectEffect(injRecs) {
                let claimed = [];
                if (!adoptChecked) {
                    adoptChecked = true;
                    oldInjRecs = fluid.adoptMarkupInjections(dokkument, injRecs, layerName);
                }
                try {
                    /** @type {DocInjectionRecord[]} */
                    const decoded = Object.values(injRecs).map(injRec =>
                        fluid.decodeInjectSFCElement(dokkument, injRec, rec.url, oldInjRecs,
                            fluid.injectionStylesForRecord(injRec, dokkument))
                    ).filter(injRec => injRec);
                    if (decoded.some(docInjRec => docInjRec.injRec.variety === "script" && docInjRec.injRec.client)) {
                        fluid.clientScriptLayers.add(layerName);
                    }
                    const shared = fluid.claimSharedScripts(dokkument, layerName, decoded);
                    claimed = shared.claimed;
                    // Load phase - acquire all material, executing nothing
                    const prepared = await Promise.all(shared.docInjRecs.map(fluid.prepareSFCElement));
                    // Any script shared with another SFC which claimed it first must have executed before ours do
                    await Promise.all(shared.awaited);
                    // The inline scripts of the SFC which are to be evaluated, which may define its layer afresh
                    const evaluated = fluid.isOutputDocument(dokkument) ? [] :
                        prepared.filter(docInjRec => docInjRec.injRec.sfcLayer === layerName);
                    const record = fluid.sfcScriptRecord(layerName);
                    if (evaluated.length > 0) {
                        if (evaluated.some(docInjRec => docInjRec.injRec.nodeId === record.ownNodeId)) {
                            record.ownNodeId = null;
                        }
                        record.found = new Set();
                    }
                    // Commit phase - one synchronous block, so no stabilisation can observe a partial set of definitions
                    // Stylesheet links return promises which settle once the sheet is applied
                    const outcomes = await Promise.all(prepared.map(fluid.doInjectSFCElement));

                    outcomes.filter(fluid.isUnavailable).forEach(outcome =>
                        fluid.log(fluid.logLevel.FAIL, `Injection failure for layer ${layerName}: `, outcome));
                    // Scripts which all evaluated without defining the SFC's layer reject it - one which failed is
                    // reported above, leaving any definition it made before in force
                    const failed = evaluated.some(docInjRec => fluid.isUnavailable(outcomes[prepared.indexOf(docInjRec)]));
                    if (evaluated.length > 0 && !failed && !injRecs[record.ownNodeId]) {
                        fluid.def(layerName, fluid.unavailable(fluid.sfcMissingDefMessage(layerName, [...record.found])));
                    }
                } finally {
                    claimed.forEach(claim => claim.resolve());
                    injDone.set(true);
                }

                Object.keys(oldInjRecs).forEach(nodeId => {
                    const newRec = injRecs[nodeId];
                    if (!newRec) {
                        fluid.clearInjRec(dokkument, nodeId);
                    }
                });
                oldInjRecs = injRecs;
            }, [rec.injRecsSignal], {name: `docInjectEffect for layer ${layerName}`});
            newDocEffect.injDone = injDone;
            rec.docInjectEffects.set(dokkument, newDocEffect);
            fluid.noteLayerInjectionInProgress(injDone);
            docEffect = newDocEffect;
        }
        return docEffect.injDone;
    };

    /**
     * Withdraw the injections of a Single File Component from every document they were bound into, e.g. once its layer
     * has been deleted - its elements, such as its styles, are removed, and its injections forgotten, so that should
     * the layer be registered once more, e.g. on undoing its deletion, they are injected afresh even if its text is
     * unchanged, defining its layer again.
     * @param {String} layerName - The name of the layer defined by the SFC
     */
    fluid.withdrawLayerInjections = function (layerName) {
        const rec = fluid.sfcStore[layerName];
        if (rec) {
            const injRecs = rec.injRecsSignal._value;
            rec.docInjectEffects.forEach((docEffect, dokkument) => {
                docEffect.dispose();
                Object.keys(fluid.isUnavailable(injRecs) ? {} : injRecs || {}).forEach(nodeId => fluid.clearInjRec(dokkument, nodeId));
            });
            rec.docInjectEffects.clear();
        }
    };

    // Hooks through which output documents participate in rendering and injection. An output document is one which
    // views render into without executing any script in it, e.g. each page of a site rendered as one component tree.
    // Only the server creates them - see FluidView-node.js, which overrides these hooks - whereas the client observes
    // at most one document, its own, and so here they describe a document which is never an output document.

    /**
     * Determine whether a document is an output document. Overridden in FluidView-node.js
     * @param {Document} dokkument - The document
     * @return {Boolean} `true` if it is an output document
     */
    fluid.isOutputDocument = function (dokkument) { // eslint-disable-line no-unused-vars
        return false;
    };

    /**
     * Determine the location of a document, against which relative URLs within it resolve. Overridden in
     * FluidView-node.js for output documents, which may have no location of their own
     * @param {Document} dokkument - The document
     * @return {URL|Location} The document's location
     */
    fluid.documentLocation = function (dokkument) {
        return dokkument.location;
    };

    /**
     * Determine the injection styles with which the scripts of Single File Components are injected into a document.
     * Overridden in FluidView-node.js, so that scripts are recorded in output documents without being executed
     * @param {Document} dokkument - The document
     * @return {Object<String, InjectionStyle>} The injection styles, keyed by `literal` and `link`
     */
    fluid.scriptInjectionStylesFor = function (dokkument) { // eslint-disable-line no-unused-vars
        return fluid.scriptInjectionStyles;
    };

    /**
     * Record in the document into which a view renders the injections of the Single File Components of its layers,
     * should the document be one into which no injection has otherwise been made. Does nothing here, and is
     * overridden in FluidView-node.js for output documents
     * @param {ComponentComputer} view - The view of the component which is rendering
     * @param {Document} dokkument - The document into which it renders
     */
    fluid.subscribeOutputDocumentInjections = function (view, dokkument) { // eslint-disable-line no-unused-vars
    };

    /**
     * Retrieve the root element of a document, as the container of a view rendering the whole of it
     * @param {Document} dokkument - The document
     * @return {Element} Its root element
     */
    fluid.documentElementOf = function (dokkument) {
        return dokkument.documentElement;
    };

    /**
     * Resolve a location to the path of the page which it designates, so that locations naming the same page compare
     * equal - any query and fragment are dropped, and a final `index.html` is taken as naming its directory
     * @param {String} location - The location, which may be relative
     * @param {String} base - The URL against which a relative location is resolved
     * @return {String} The path of the page, e.g. "/post/x/"
     */
    fluid.pagePathOf = function (location, base) {
        return new URL(location, base).pathname.replace(/\/index\.html$/, "/");
    };

    /**
     * Resolve a location to the URL of the page which it designates, as by `fluid.pagePathOf`
     * @param {String} location - The location, which may be relative
     * @param {String} base - The URL against which a relative location is resolved
     * @return {String} The URL of the page, without query or fragment
     */
    fluid.pageUrlOf = function (location, base) {
        return new URL(location, base).origin + fluid.pagePathOf(location, base);
    };

    /**
     * Express a site's base URL as the URL of its root directory, whether or not it ends with a slash
     * @param {String} baseURL - The site's base URL, e.g. "https://example.org/blog"
     * @return {String} The URL of the site's root directory, e.g. "https://example.org/blog/"
     */
    fluid.siteDirectoryOf = function (baseURL) {
        return baseURL.replace(/\/?$/, "/");
    };

    /**
     * Resolve a location to the path of the page which it designates relative to the path of a site's root directory,
     * whatever the origin of either - so that a page is recognised wherever the site is served
     * @param {String} location - The location, which may be relative
     * @param {String} base - The URL against which a relative location is resolved
     * @param {String} siteRoot - The URL of the site's root directory, e.g. "https://example.org/blog/"
     * @return {String|undefined} The path of the page relative to the site's root, e.g. "post/x/", or `undefined` if the
     * page does not lie within it
     */
    fluid.sitePathOf = function (location, base, siteRoot) {
        const rootPath = new URL(siteRoot).pathname.replace(/\/?$/, "/");
        const pagePath = fluid.pagePathOf(location, base);
        return pagePath.startsWith(rootPath) ? pagePath.substring(rootPath.length) : undefined;
    };

    /**
     * Compute the relative URL of a site's root directory from a page of the site
     * @param {String} sitePath - The path of the page relative to the site's root, as by `fluid.sitePathOf`
     * @return {String} The relative URL of the site's root, e.g. "../../" from "post/x/", or "./" from the root itself
     */
    fluid.relativeSiteRoot = function (sitePath) {
        return "../".repeat((sitePath.match(/\//g) ?? []).length) || "./";
    };

    // The attribute recording on the root element of a page rendered as an output document of a site the relative URL
    // of the site's root - by which the page, once live on the client, recognises its own location wherever the site
    // is served - see fluid.hostDocumentElement in FluidView-browser.js
    fluid.siteRootAttribute = "fluid-site-root";

    // TODO: need equivalent for server-style injections where there is no document - this would use "require" or "import".
    // This is the point at which fluid.layerLoaders is triggered for a layer which is imported - see fluid.loadImport
    /**
     * Ensures that the specified layers are loaded and their imports are bound to the document.
     * @param {Shadow} shadow - The shadow object representing the component context.
     * @param {String} layerName - A layer name to check and load imports for.
     * @return {Signal<true>} A signal which resolves when imports are done
     */
    fluid.ensureImportsLoaded = function (shadow, layerName) {
        // A layer cannot be defined by injecting its SFC into an output document, in which nothing executes
        const found = fluid.findDocument(shadow);
        const importRec = fluid.importMap[layerName];
        // A component with no document of its own, e.g. a free component on the server, has its layer's file injected
        // into the document which declared the import, e.g. the host document of a static build
        const dokkument = found && !fluid.isOutputDocument(found) ? found : fluid.defaultDocument ?? importRec?.dokkument;
        // The layer is demanded, so its file is loaded, if it is imported and is not already loading
        fluid.loadImport(layerName);
        if (importRec && dokkument === undefined) {
            // A component with no document, e.g. an avatar or a free component with no container on the server, cannot
            // inject the layer's SFC - its layer remains unavailable until the SFC is injected into a document for
            // another component
            return fluid.cell(fluid.unavailable(`No document into which imports for ${layerName} can be injected`, "pending"),
                {name: `Imports awaited for ${layerName}`});
        } else if (importRec) {
            // TODO: We could use the return value of this to stick in the layer store, so that we could report whether
            // a layer was pending and what it was waiting for - we could use fluid.writeLayer for this, and fix it
            // so that it didn't update history for unvailable transitions
            const injDone = fluid.subscribeDocToInjections(layerName, dokkument);
            if (fluid.isUnavailable(injDone.get())) {
                fluid.writeLayer(layerName, injDone);
            }
            return injDone;
        } else {
            return fluid.cell(true, {name: `Imports loaded for ${layerName}`});
        }
        // TODO: Return currently ignored - we react to injections through effects on layer store
    };

    /**
     * Inserts a new element into the DOM based on the provided template, ensuring no duplicate
     * element with the same `data-fl-key` exists within the parent node. If a duplicate is found,
     * the existing element is returned instead of inserting a new one. It's assumed that reconciliation of the
     * remainder of the template will be done later via fluid.patchChildren or similar.
     *
     * The function supports four strategies for insertion:
     * - `first`: Inserts the new element as the first child of the parent node.
     * - `last`: Appends the new element as the last child of the parent node.
     * - `before`: Inserts the new element before the reference node.
     * - `after`: Inserts the new element after the reference node.
     *
     * @param {String} strategy - The insertion strategy, either "first", "last", "before", or "after".
     * @param {String} key - A unique key to identify the element. If a child with the same key exists, it will be reused.
     * @param {VNode} templateTree - A template string of HTML from which the root tag will be extracted.
     * @param {Element} parentNode - The parent DOM node in which to insert the new node.
     * @param {Element} [referenceNode] - The node relative to which the new node will be inserted (used with "before" and "after").
     * @return {Element} The newly created or existing DOM element.
     */
    fluid.insertChildContainer = function (strategy, key, templateTree, parentNode, referenceNode) {
        const tagName = templateTree.children[0].tag;

        if (!tagName) {
            return fluid.unavailable({cause: `Invalid template: Unable to determine tag name from ${templateTree.children[0]}`});
        }

        if (key) {
            const child = [...parentNode.children].find(child => child.getAttribute("data-fl-transient-key") === key);
            if (child) {
                return child;
            }
        }
        const dokkument = parentNode.ownerDocument;
        const newNode = dokkument.createElement(tagName);
        if (strategy === "first") {
            parentNode.insertBefore(newNode, parentNode.firstChild);
        } else if (strategy === "last") {
            parentNode.appendChild(newNode);
        } else if (strategy === "before") {
            parentNode.insertBefore(newNode, referenceNode);
        } else if (strategy === "after") {
            parentNode.insertBefore(newNode, referenceNode.nextSibling);
        }
        newNode.setAttribute("data-fl-transient-key", key);
        return newNode;
    };

    /**
     * A registry that maps container elements to their associated component instances.
     * This is used to track which component is responsible for rendering a specific container.
     *
     * @type {WeakMap<Element, Shadow>}
     */
    fluid.viewContainerRegistry = new WeakMap();

    /**
     * The elements rendered as component islands within verbatim markup - see `allocateIsland` in
     * `fluid.activateTemplate`. Each bears `fluid-layers`, as an element which boots itself does, but is rendered by a
     * child of the component whose markup holds it, and so must never be booted by the document's self-boot effect -
     * which would otherwise instantiate a second, free, component over it whenever it sees the element before the
     * island's own view has registered it in `fluid.viewContainerRegistry`, e.g. whilst the island's SFC is loading
     * @type {WeakSet<Element>}
     */
    fluid.islandElements = new WeakSet();

    /**
     * Name the member of a component placed in a template by `fluid-layers` without a `fluid-id` - the last segment of
     * its first layer's name, e.g. "historyChart" for "energy.historyChart"
     * @param {String} layerName - The layer's name
     * @return {String} The member name, or "" if the layer's name has none
     */
    fluid.layerMemberName = layerName => layerName.split(".").pop().replace(/[^\w$-]/g, "");

    // The attribute marking the root element of a page whose own component tree will be booted over the whole of it, e.g.
    // from its model - so that the document's self-boot effect boots none of its elements, e.g. the islands of its
    // content, which the page's components render as their children, as free components of their own
    fluid.pageBootAttribute = "fluid-page-boot";

    fluid.noteViewContainerRegistry = function (element, shadow) {
        const existing = fluid.viewContainerRegistry.get(element);
        if (!existing || existing.path.length < shadow.path.length) {
            fluid.viewContainerRegistry.set(element, shadow);
        }
    };

    fluid.shadowForElement = element => {
        const shadow = fluid.viewContainerRegistry.get(element);
        return shadow && !/^fullPageEditor-\d+\.inspectOverlay$/.test(shadow.path) ? shadow : null;
    };

    fluid.shadowForElementParent = element => {
        while (element) {
            const shadow = fluid.shadowForElement(element);
            if (shadow) {
                return {shadow, container: element};
            }
            element = element.parentElement;
        }
    };

    fluid.unavailableElement = fluid.unavailable("DOM element not available", "config");

    fluid.allocateVNodeEffect = function (vnode, effectMaker) {
        vnode.elementSignal ||= fluid.cell(fluid.unavailableElement, {name: `Element signal for vnode ${vnode._id}`});
        const renderEffect = effectMaker(vnode);

        fluid.pushArray(vnode, "renderEffects", renderEffect);
        return renderEffect;
    };

    /**
     * @callback DomApplyFunction
     * @param {HTMLElement} element - The DOM element to which the function applies changes.
     * @param {String|Number|Boolean} value - The rendered content to be applied.
     */

    /**
     * Binds a rendered signal or static value to a virtual DOM node and applies a function when the DOM element is available.
     *
     * @param {Effect[]} templateEffects - An array of effects to contribute any allocated effects to
     * @param {VNode} vnode - The virtual DOM node to bind to.
     * @param {Signal|String|Number|Boolean} rendered - A signal or static value representing the rendered content.
     * @param {DomApplyFunction} applyFunc - A function that applies the rendered content to the actual DOM element.
     */
    fluid.bindDomTokens = function (templateEffects, vnode, rendered, applyFunc) {
        if (fluid.isSignal(rendered)) {
            const bindEffect = fluid.allocateVNodeEffect(vnode, vnode => {
                const togo = fluid.cell.effect( function (element, text) {
                    if (!fluid.isUnavailable(element)) {
                        if (fluid.isUnavailable(text)) {
                            fluid.reportRenderError({shadow: vnode.shadow, container: element, unavailable: text});
                        } else {
                            applyFunc(element, text);
                        }
                    }
                }, [vnode.elementSignal, rendered], {isFree: true, name: "bindDomTokens"});
                togo.$variety = "bindDomTokens";
                togo.$vnode = vnode;
                return togo;
            });
            templateEffects.push(bindEffect);
        }
    };

    /**
     * Bind the classes interpolated into the class attribute of a template node, contributing them as one of the
     * writers of its element's classes - see `fluid.applyClassTokens`. As for any attribute binding, whilst the value is
     * unavailable, e.g. pending I/O, it contributes no classes, rather than rendering an error in place of the element.
     * @param {Effect[]} templateEffects - The effects of the template, to which the binding effect is added
     * @param {VNode} vnode - The template node
     * @param {Cell<String>} rendered - The rendered value of the class attribute
     */
    fluid.bindDomClassTokens = function (templateEffects, vnode, rendered) {
        const bindEffect = fluid.allocateVNodeEffect(vnode, vnode => {
            const togo = fluid.cell.effect(function (element, text) {
                if (!fluid.isUnavailable(element)) {
                    fluid.applyClassTokens(element, fluid.classWriterOf(vnode), fluid.isUnavailable(text) ? null : text);
                }
            }, [vnode.elementSignal, rendered], {isFree: true, name: "bindDomClassTokens"});
            togo.$variety = "bindDomTokens";
            togo.$vnode = vnode;
            return togo;
        });
        templateEffects.push(bindEffect);
    };

    let domId = 1;

    fluid.allocateDomId = function (el) {
        el.flDomId = el.flDomId || domId++;
    };

    /**
     * Bind the root VNode of a component's rendered tree to its container, registering the container against the
     * component in `fluid.viewContainerRegistry` and relaying it into the rendered element cell of its view, from which
     * the view's `container` is published - see fluid.renderedElementCell
     * @param {Effect[]} templateEffects - An array of effects to contribute any allocated effects to
     * @param {VNode} vnode - The root VNode of the component's rendered tree
     * @param {ComponentComputer} self - The component whose view is rendered
     * @param {ComponentComputer} view - The view subcomponent of `self`
     */
    fluid.bindContainer = function (templateEffects, vnode, self, view) {
        const shadow = self[$m];
        const bindEffect = fluid.allocateVNodeEffect(vnode, vnode => {
            const togo = fluid.cell.effect(function (element) {
                fluid.noteViewContainerRegistry(element, shadow);
            }, [vnode.elementSignal], {name: "fluid.bindContainer effect"});
            togo.$variety = "bindContainer";
            togo.$vnode = vnode;
            return togo;
        });
        templateEffects.push(bindEffect);
        fluid.renderedElementCell(view[$m]).computed(x => x, [vnode.elementSignal]);
    };

    fluid.removeDomListeners = function (vTreeRec) {
        vTreeRec.forEach(({el, event, rawHandler, modifiers, vnodeId}) => {
            el.removeEventListener(event, rawHandler, modifiers);
            // console.log(`Removed handler to ${event} for vnode ${vnodeId} for DOM element ${el.flDomId} `, el);
            if (vnodeId && el.flEventsBound) {
                delete el.flEventsBound[vnodeId];
            }
        });
    };

    fluid.allocateEventBindingEffect = function (templateEffects, vnode) {
        const bindEffect = fluid.allocateVNodeEffect(vnode, vnode => {
            const vTreeRec = [];
            const togo = fluid.cell.effect(function (element) {
                fluid.allocateDomId(element);
                // console.log("Event binding effect activating for vnode " + vnode._id + " element ", element.flDomId, " on ", vnode.on);
                // The effect runs afresh whenever the vnode's element is notified - remove any listeners bound by an
                // earlier run, to an earlier element or this one, so that a handler is never bound more than once
                fluid.removeDomListeners(vTreeRec);
                vTreeRec.length = 0;
                fluid.applyOns(vnode, vnode.shadow, element, vnode.on, vTreeRec);
            }, [vnode.elementSignal], {
                onDispose: () => {
                    fluid.removeDomListeners(vTreeRec);
                },
                name: `eventBindingEffect for vnode ${vnode._id}`
            });
            togo.$variety = "bindEvents";
            togo.$vnode = vnode;
            togo.vTreeRec = vTreeRec;
            fluid.log("Allocated event binding effect for vnode id " + vnode._id + " cell id " + togo.cellId + " with on ", vnode.on);
            return togo;
        });
        templateEffects.push(bindEffect);
    };

    /**
     * Attributes whose presence alone denotes `true`, so that a false value must be expressed by their removal.
     * @type {Set<String>}
     */
    fluid.booleanAttrs = new Set(["disabled", "checked", "selected", "readonly", "required", "hidden", "multiple",
        "open", "inert", "autofocus", "novalidate", "indeterminate", "defer", "async", "nomodule", "itemscope", "autoplay",
        "loop", "muted", "playsinline", "controls", "allowfullscreen", "reversed"]);

    /**
     * @typedef {Object} LiveStateRecord
     * @property {String} prop - The DOM property holding the live state corresponding to the attribute
     * @property {String} event - The DOM event signalling that the user has changed the live state
     */

    /**
     * Attributes whose live state is held in a DOM property which may diverge from the attribute, either because the
     * attribute only represents a default (`value`, `checked`, `selected`), because the user may change it (`open`),
     * or because the attribute is unknown to HTML and is materialised only for serialisation (`indeterminate`).
     * A bound attribute in this table writes both the attribute and the property, and listens to the named event in
     * order to write the user's change back to the bound model value.
     * @type {Object<String, LiveStateRecord>}
     */
    fluid.liveStateAttrs = {
        value: {prop: "value", event: "input"},
        checked: {prop: "checked", event: "change"},
        selected: {prop: "selected", event: "change"},
        open: {prop: "open", event: "toggle"},
        indeterminate: {prop: "indeterminate", event: "change"}
    };

    /**
     * Determine whether a value bound to an attribute should cause the attribute to be absent. Boolean `false` denotes
     * absence except for `aria-` attributes, for which "true" and "false" are meaningful tokens.
     * @param {String} key - The attribute name
     * @param {any} value - The bound value
     * @return {Boolean} `true` if the attribute should be removed
     */
    fluid.isAbsentAttrValue = function (key, value) {
        const isFalse = value === false && !key.startsWith("aria-");
        return isFalse || value === null || value === undefined || fluid.isUnavailable(value);
    };

    /**
     * Coerce a value arriving from a template binding for an attribute - the String "false" bound to a boolean
     * attribute is taken to mean `false`, since nobody binding it means it to denote presence.
     * @param {String} key - The attribute name
     * @param {any} value - The bound value
     * @return {any} The coerced value
     */
    fluid.coerceBoundAttrValue = function (key, value) {
        return fluid.booleanAttrs.has(key) && value === "false" ? false : value;
    };

    // The attributes holding URLs which `fluid.siteRelativeAttrValue` resolves against the root of a page's site
    fluid.siteUrlAttrs = new Set(["href", "src"]);

    /**
     * Resolve a site-absolute URL written into an attribute of a page of a site - one beginning with a single "/", e.g.
     * "/css/main.css" - against the root of the site, as the page's root element records it in
     * `fluid.siteRootAttribute`, e.g. to "../../css/main.css". Such a URL means the site's resource wherever the site
     * is served from - at the root of a domain, beneath a path, or from files - and the page renders the same markup on
     * the server and on the client, so that no pass over the output is needed to make it relative (Hugo's
     * `relativeURLs`). This applies to every attribute written by rendering, whether bound in a template or held in
     * verbatim markup, e.g. that of content rendered from markdown. A page which does not record its site's root, and
     * any other URL, is left as written.
     * @param {Element} element - The element to which the attribute is written
     * @param {String} key - The attribute name
     * @param {any} value - The value to be written
     * @return {any} The value, with a site-absolute URL resolved against the site's root
     */
    fluid.siteRelativeAttrValue = function (element, key, value) {
        let togo = value;
        if (fluid.siteUrlAttrs.has(key) && typeof(value) === "string" && value.startsWith("/") && !value.startsWith("//")) {
            const siteRoot = element.ownerDocument?.documentElement?.getAttribute(fluid.siteRootAttribute);
            if (siteRoot) {
                togo = siteRoot + value.substring(1);
            }
        }
        return togo;
    };

    /**
     * Materialise the serialisable form of an attribute value onto a DOM element. This is normally the attribute
     * itself, but the value of a `textarea` is materialised as its text content, and the value of a `select` as
     * `selected` attributes on its options.
     * @param {Element} element - The element to be updated
     * @param {String} key - The attribute name
     * @param {any} value - The value to be materialised
     */
    fluid.materialiseAttr = function (element, key, value) {
        value = fluid.siteRelativeAttrValue(element, key, value);
        const absent = fluid.isAbsentAttrValue(key, value);
        const tag = element.localName;
        if (key === "value" && tag === "textarea") {
            const text = absent ? "" : String(value);
            if (element.textContent !== text) {
                element.textContent = text;
            }
        } else if (key === "value" && tag === "select") {
            const text = absent ? null : String(value);
            [...element.options].forEach(option => fluid.applyAttr(option, "selected", option.value === text));
        } else if (absent) {
            if (element.hasAttribute(key)) {
                element.removeAttribute(key);
            }
        } else {
            const attrValue = fluid.booleanAttrs.has(key) ? "" : String(value);
            if (element.getAttribute(key) !== attrValue) {
                element.setAttribute(key, attrValue);
            }
        }
    };

    /**
     * Apply a value to a DOM element under a single attribute name, materialising it as an attribute so that the
     * element serialises faithfully, and also writing any live state property so that the element's visible state agrees.
     * @param {Element} element - The element to be updated
     * @param {String} key - The attribute name as written in the template
     * @param {any} value - The value to be applied
     */
    fluid.applyAttr = function (element, key, value) {
        fluid.materialiseAttr(element, key, value);
        const live = fluid.liveStateAttrs[key];
        // The live state of a select is held by its options, which have been written by fluid.materialiseAttr
        if (live && live.prop in element && element.localName !== "select") {
            const absent = fluid.isAbsentAttrValue(key, value);
            const propValue = fluid.booleanAttrs.has(key) ? !absent : (absent ? "" : String(value));
            // Guard against redundant writes, which would reset the caret in a focused input
            if (element[live.prop] !== propValue) {
                element[live.prop] = propValue;
            }
        }
    };

    /**
     * Resolve the site to which a write at a site is directed, in the same way as a write through the component proxy.
     * A write beneath a member sourced from another site, e.g. `range.checked` beneath a `$for` iteration variable
     * `range`, is directed upstream to that site, i.e. into the original element of the source. A write to the sourced
     * member itself is not redirected, since it rebinds the member locally.
     * @param {Site} site - The site being written
     * @return {Site} The site to which the write is directed
     */
    fluid.lensedWriteSite = function (site) {
        let togo = site;
        // Try the shortest prefix first, since the proxy hands off to the first sourced member it traverses
        for (let i = 1; i < site.segs.length && togo === site; ++i) {
            const prefix = site.segs.slice(0, i);
            const upstream = fluid.upstreamSite(site.shadow, prefix);
            if (upstream.shadow !== site.shadow || !fluid.arrayEqual(upstream.segs, prefix)) {
                // The upstream site may itself lie beneath a sourced member of its own component
                togo = fluid.lensedWriteSite({shadow: upstream.shadow, segs: [...upstream.segs, ...site.segs.slice(i)]});
            }
        }
        return togo;
    };

    /**
     * Resolve the model site to which a template reference bound to an attribute could write back a user's change.
     * A write beneath a member sourced from another site is directed upstream, as for a write through the component
     * proxy - see `fluid.lensedWriteSite`. A site holding a signal product such as `$compute` is not writeable - although
     * a linked member of a reactive root is, since its link only writes into it, and a `$lens` is, together with any
     * path within it, since a write to it is applied to its source through its backward arc - see fluid.findLensSite.
     * @param {Signal} token - The live reference bound to the attribute, as resolved by `fluid.fetchContextReference`
     * @return {Site|null} The writeable site, or `null` if there is none
     */
    fluid.writeableAttrSite = function (token) {
        const sited = fluid.deSignalToSite(token);
        const site = fluid.isSignal(sited) && sited.$variety === "$sitedRef" ? fluid.lensedWriteSite(sited.site) : null;
        // Refuse a write to a computed member, or to any path within one, which would otherwise replace the member
        // with a writable value holding only the path written, detaching it from its inputs. A reactive root is
        // writable throughout, as is a lens, so the search ends at either
        let isProduct = false;
        if (site) {
            for (let i = 1; i <= site.segs.length; ++i) {
                const rec = fluid.get(site.shadow.shadowMap, [...site.segs.slice(0, i), $m]);
                if (rec?.reactiveRoot || rec?.handlerRecord?.key === "$lens") {
                    break;
                } else if (rec?.signalRecord && rec.handlerRecord !== fluid.reactiveLinkExpanderRecord) {
                    isProduct = true;
                    break;
                }
            }
        }
        return site && !isProduct ? site : null;
    };

    /**
     * Respond to a user's change to the live state of an element bound to an attribute. If the attribute is bound to
     * a single writeable reference, the change is written back to it, and the attribute will be updated by its binding.
     * Otherwise the attribute is rematerialised from the live state so that the element continues to serialise faithfully.
     * @param {Element} element - The element whose live state has changed
     * @param {String} key - The attribute name
     * @param {Signal|null} token - The single live reference bound to the attribute, if there is one
     */
    fluid.liveStateChanged = function (element, key, token) {
        const live = fluid.liveStateAttrs[key];
        const propValue = element[live.prop];
        const value = fluid.booleanAttrs.has(key) ? Boolean(propValue) : propValue;
        const site = token ? fluid.writeableAttrSite(token) : null;
        if (site) {
            fluid.setForComponent(site.shadow.that, site.segs, value);
        } else {
            fluid.materialiseAttr(element, key, value);
        }
    };

    /**
     * Return the sources carried by changes made by the user through the view of a component, e.g. by handlers bound in
     * its template to DOM events or the live state of its elements - `"dom"`, marking all of the user's activity, and
     * the source of changes originated by the component itself, matched by an effect excluding `"self"` - see
     * fluid.selfSource
     * @param {Shadow} shadow - The shadow of the component whose view received the user's activity
     * @return {any[]} The sources
     */
    fluid.domSources = function (shadow) {
        return ["dom", shadow];
    };

    /**
     * Allocate an effect which listens for a user's changes to the live state of an element bound to an attribute
     * named in `fluid.liveStateAttrs`, removing the listener when the template's effects are disposed.
     * @param {Effect[]} templateEffects - An array of effects to contribute the allocated effect to
     * @param {VNode} vnode - The virtual DOM node holding the attribute
     * @param {String} key - The attribute name
     * @param {Signal|null} token - The single live reference bound to the attribute, if there is one
     */
    fluid.allocateLiveStateEffect = function (templateEffects, vnode, key, token) {
        const event = fluid.liveStateAttrs[key].event;
        const bindEffect = fluid.allocateVNodeEffect(vnode, vnode => {
            let bound = null;
            const unbind = function () {
                if (bound) {
                    bound.element.removeEventListener(event, bound.listener);
                    bound = null;
                }
            };
            const togo = fluid.cell.effect(function (element) {
                unbind();
                const listener = fluid.cell.withAmbientSource(fluid.domSources(vnode.shadow), () => fluid.liveStateChanged(element, key, token));
                element.addEventListener(event, listener);
                bound = {element, listener};
            }, [vnode.elementSignal], {
                onDispose: unbind,
                name: `liveStateEffect for attribute ${key} of vnode ${vnode._id}`
            });
            togo.$variety = "bindLiveState";
            togo.$vnode = vnode;
            return togo;
        });
        templateEffects.push(bindEffect);
    };

    /**
     * Bind a rendered attribute value to the DOM element corresponding to a virtual node. An unavailable value causes
     * the attribute to be absent. If the attribute is named in `fluid.liveStateAttrs`, its live state property is also
     * bound, and user changes to it are written back to the model.
     * @param {Effect[]} templateEffects - An array of effects to contribute any allocated effects to
     * @param {VNode} vnode - The virtual DOM node holding the attribute
     * @param {String} key - The attribute name
     * @param {Signal<any>} bound - A signal for the value to be applied to the attribute
     * @param {Signal|null} token - The single live reference bound to the attribute, if there is one
     */
    fluid.bindDomAttr = function (templateEffects, vnode, key, bound, token) {
        const bindEffect = fluid.allocateVNodeEffect(vnode, vnode => {
            const togo = fluid.cell.effect(function (element, value) {
                if (!fluid.isUnavailable(element)) {
                    fluid.applyAttr(element, key, fluid.coerceBoundAttrValue(key, value));
                }
            }, [vnode.elementSignal, bound], {isFree: true, name: `bindDomAttr for attribute ${key}`});
            togo.$variety = "bindDomAttr";
            togo.$vnode = vnode;
            return togo;
        });
        templateEffects.push(bindEffect);
        if (fluid.liveStateAttrs[key]) {
            fluid.allocateLiveStateEffect(templateEffects, vnode, key, token);
        }
    };

    /**
     * Return a function that conditionally negates its input based on the given flag.
     * @param {Boolean} negate - If `true`, returns a function that negates its input; otherwise, returns fluid.identity
     * @return {Function} A function that optionally negates its input.
     */
    fluid.liftNegate = negate => negate ? x => !x : fluid.identity;

    /**
     * Apply a transformation function to the value of a `Signal`, producing a new computed `Signal`. If the function is
     * `fluid.identity` the original signal is returned.
     * @param {Signal<any>} sig - The input signal to transform.
     * @param {Function} func - The transformation function to apply to the signal's value.
     * @return {Signal<any>} A computed signal reflecting the transformed value.
     */
    fluid.mapSignal = (sig, func) => func === fluid.identity ? sig : fluid.cell(undefined, {name: "fluid.mapSignal"})
        .computed( value => {
            return func(value);
        }, [sig], {mapArg: fluid.deproxyAndDesignal});

    /**
     * Resolve a function call interpolated into a template, e.g. `@{fluid.tests.urlize({self}.tag)}`, into a signal
     * for its result. As for a `$compute` record, the function is invoked afresh whenever any of its arguments changes.
     * @param {AtTemplateToken} token - The parsed token holding the call
     * @param {Shadow} shadow - The shadow of the component against which the call's references are resolved
     * @return {Signal<any>} A signal for the result of the call
     */
    fluid.expandTemplateCall = function (token, shadow) {
        const {func, resolvedArgs} = fluid.resolveFuncRecord(token.call, shadow, ["$template"]);
        const name = `template call ${token.raw} at path ${shadow.path}`;
        const togo = fluid.cell(undefined, {name}).computed(fluid.makeFuncDispatcher(func),
            fluid.flattenedArgCells(resolvedArgs, name));
        togo.$variety = "$compute";
        return togo;
    };

    /**
     * Resolve a token interpolated into a template into a signal for its value
     * @param {AtTemplateToken} token - The parsed token - a reference or a function call
     * @param {Shadow} shadow - The shadow of the component against which the token is resolved
     * @return {Signal<any>} A signal for the token's value
     */
    fluid.templateTokenSignal = function (token, shadow) {
        return token.call ? fluid.expandTemplateCall(token, shadow) : fluid.fetchContextReference(token.parsed, shadow);
    };

    /**
     * Renders a parsed string template against the local component tree by replacing tokens with their corresponding values.
     * Tokens that are primitives remain unchanged, while signal tokens are resolved and then the resulting token
     * string concatenated.
     *
     * @param {Array<string|ParsedContext>} tokens - An array of tokens, where each token is either a string
     *        or an object with a `key` property indicating a path in the source.
     * @param {Shadow} shadow - The shadow record of the component where the reference is held
     * @return {String|Signal<string>} A computed signal representing the resolved string.
     */
    fluid.renderComputedStringTemplate = function (tokens, shadow) {
        if (tokens.length === 0) {
            return "";
        } else if (tokens.length === 1 && typeof(tokens[0]) === "string") {
            return tokens[0];
        } else {
            const liveTokens = tokens.map(token => fluid.isPrimitive(token) ? token : fluid.templateTokenSignal(token, shadow));
            const togo = fluid.cell(undefined, {name: "renderComputedStringTemplate"}).computed(function (...tokens) {
                return tokens.join("");
            }, liveTokens, {mapArg: fluid.deSignal});
            togo.$tokens = liveTokens;
            return togo;
        }
    };

    /**
     * Processes an attribute directive found on a virtual node.
     *
     * @param {VNode} vnode - The virtual node to which the attribute belongs.
     * @param {String} value - The attribute value, holding a directive through beginning with "v-"
     * @param {String} key - The name of the attribute.
     * @param {Shadow} shadow - The shadow for the component in whose context the attribute is processed.
     * @param {Effect[]} templateEffects - An array of effects to contribute any allocated effects to
     */
    fluid.processVNodeAttribute = function (vnode, value, key, shadow, templateEffects) {
        const firstChar = key.charCodeAt(0);
        if (firstChar === 64) { // @
            if (key.startsWith("@on")) {
                // A single effect binds all of the vnode's handlers, and so is allocated only for its first
                if (!vnode.on) {
                    fluid.allocateEventBindingEffect(templateEffects, vnode);
                }
                fluid.pushArray(vnode, "on", {onKey: key.slice(3).toLowerCase(), onValue: value});
            } else if (key === "@class") {
                const parts = value.split(",").map(part => part.trim());
                const clazz = Object.fromEntries(parts.map(part => {
                    const [key, ref] = part.split(":");
                    if (ref === undefined) {
                        // TODO: Figure out how to route template syntax errors back to template source
                        fluid.fail(`Malformed @class entry "${part}" in value "${value}" - expected className:@{reference}`);
                    }
                    const negate = ref.startsWith("!");
                    const effRef = negate ? ref.substring(1) : ref;
                    const tokens = fluid.parseAtStringTemplate(effRef);
                    const rendered = fluid.renderComputedStringTemplate(tokens, shadow);
                    const negMap = fluid.liftNegate(negate);
                    // Unwrap the primitive token so it is more principled to check for falsy during compositeTemplate
                    const renderedPrim = fluid.isSignal(rendered) ? fluid.mapSignal(rendered.$tokens[0], negMap) : negMap(rendered);
                    return [key, renderedPrim];
                }));
                vnode["class"] = clazz;
            }
            delete vnode.attrs[key];
        } else {
            const tokens = fluid.parseAtStringTemplate(value);
            const rendered = fluid.renderComputedStringTemplate(tokens, shadow);
            // A class attribute alongside @class is rendered together with it, by the allClass computer allocated in
            // fluid.activateTemplate
            const withClassDirective = key === "class" && (vnode["class"] !== undefined || "@class" in vnode.attrs);
            if (fluid.isSignal(rendered) && withClassDirective) {
                rendered.$source = value;
                vnode.attrs[key] = rendered;
            } else if (fluid.isSignal(rendered) && key === "class") {
                // An interpolated class contributes its classes as one of the writers of the element's classes, as does
                // @class - see fluid.applyClassTokens
                rendered.$source = value;
                fluid.bindDomClassTokens(templateEffects, vnode, rendered);
                vnode.attrs[key] = rendered;
            } else if (fluid.isSignal(rendered)) {
                rendered.$source = value;
                // A template consisting of a single reference binds its raw value so that booleans survive
                const token = tokens.length === 1 ? rendered.$tokens[0] : null;
                const bound = token ? fluid.cell(undefined, {name: `raw attribute value for ${key} of vnode ${vnode._id}`})
                    .computed(fluid.identity, [token], {mapArg: fluid.deproxyAndDesignal}) : rendered;
                fluid.bindDomAttr(templateEffects, vnode, key, bound, token);
                vnode.boundAttrs ||= {};
                vnode.boundAttrs[key] = bound;
                vnode.attrs[key] = rendered; // Mark to reconciler that it is a signal so it should ignore it
                if (key === "value" && vnode.tag === "textarea") {
                    // The textarea's value is materialised as its content, which the reconciler must leave alone
                    delete vnode.children;
                }
            } else {
                // A literal value, which may differ from the template's if it held an escaped "@@{"
                vnode.attrs[key] = rendered;
            }
        }
    };

    // Simple utility to allow us to layer live signals on top of signal sources in a VTree
    fluid.getSignalSource = function (ref) {
        return fluid.isSignal(ref) ? ref.$source : ref;
    };

    // The reference to the filtering of templates, resolved once - see fluid.templateFilter
    fluid.templateFilterRef = null;

    /**
     * A layer borne by a component which filters the vTree of every template as it is activated, whilst its `filtering`
     * is true, by its method `filterTemplate` - e.g. the in-browser editor, marking up what may be edited in place whilst
     * it edits the page itself. The framework knows of such a component by this layer alone, resolving
     * `{fluid.templateFilter}` from each template's scope - see fluid.activateTemplate
     */
    fluid.def("fluid.templateFilter", {
        $layers: "fluid.component",
        // Whether templates are filtered
        filtering: false,
        // Filter the vTree of a template as it is activated - called with the vTree and the component rendering it,
        // returning the vTree filtered
        filterTemplate: "$method:fluid.identity({0})",
        // Not "framework", whose layers place their components in scope under no name of theirs
        $variety: "frameworkAux"
    });

    fluid.effVTree = function (vTree, elideParent) {
        return elideParent ? (vTree.children[0] || vTree) : vTree;
    };

    /**
     * Determine whether a node of a template matches the predicates of one compound of a selector parsed with
     * `fluid.templateCSSMatcher`
     * @param {VNode} vnode - The node to be tested
     * @param {Object[]} predList - The predicates of the compound, each holding one of `tag`, `clazz`, `id` or `member`
     * @return {Boolean} `true` if the node matches every predicate
     */
    fluid.matchVNodePredicates = function (vnode, predList) {
        const attrs = vnode.attrs || {};
        return vnode.tag !== undefined && predList.every(pred =>
            pred.tag !== undefined ? vnode.tag === pred.tag :
                pred.clazz !== undefined ? (attrs["class"] || "").split(/\s+/).includes(pred.clazz) :
                    pred.id !== undefined ? attrs.id === pred.id :
                        pred.member !== undefined ? attrs["@id"] === pred.member : true);
    };

    /**
     * Determine whether a node of a template matches a selector parsed with `fluid.templateCSSMatcher`, whose compounds
     * other than the last are matched against the node's ancestors as for CSS descendant and child combinators. The
     * tree's nodes must have their `parentNode` members assigned.
     * @param {VNode} vnode - The node to be tested
     * @param {ParsedSelector[]} parsed - The parsed selector
     * @param {Number} [index] - The index of the compound to be matched against `vnode`, by default the last
     * @return {Boolean} `true` if the node matches the selector
     */
    fluid.matchVNodeSelector = function (vnode, parsed, index = parsed.length - 1) {
        let togo = false;
        if (fluid.matchVNodePredicates(vnode, parsed[index].predList)) {
            if (index === 0) {
                togo = true;
            } else if (parsed[index - 1].child) {
                togo = !!vnode.parentNode && fluid.matchVNodeSelector(vnode.parentNode, parsed, index - 1);
            } else {
                for (let ancestor = vnode.parentNode; ancestor && !togo; ancestor = ancestor.parentNode) {
                    togo = fluid.matchVNodeSelector(ancestor, parsed, index - 1);
                }
            }
        }
        return togo;
    };

    /**
     * Find all nodes of a template tree matching a selector, which may designate a node by tag, `.class`, `#id` or, as
     * `@member`, by the member name it bears as `@id`, and combine these with descendant and child (`>`) combinators
     * @param {VNode} tree - The root of the tree, whose nodes have their `parentNode` members assigned
     * @param {String} selector - The selector, e.g. `.ponder-title`, `@postMeta` or `header h1.title`
     * @return {VNode[]} The matching nodes, in document order
     */
    fluid.queryVTree = function (tree, selector) {
        const parsed = fluid.parseSelector(selector, fluid.templateCSSMatcher);
        const results = [];
        const visit = function (vnode) {
            if (fluid.matchVNodeSelector(vnode, parsed)) {
                results.push(vnode);
            }
            if (vnode.children) {
                vnode.children.forEach(visit);
            }
        };
        visit(tree);
        return results;
    };

    // The dispositions in which a partial template's nodes may be composited relative to the node matching its selector
    fluid.partialDispositions = ["before", "after", "first", "last", "replace", "remove"];

    /**
     * @typedef {Object} PartialContribution
     * @property {String} layerName - The layer contributing the partial template
     * @property {String} relativeContainer - Its default cutpoint, of the form `disposition: selector`
     * @property {VNode|Unavailable|null} template - Its parsed template, a tree whose top-level nodes are composited, or
     * `null` if it has none, as for a contribution which only removes a node
     */

    /**
     * Collect the partial templates contributed by the layers of a component, in order of the precedence of those
     * layers, weakest first. A layer contributes a partial template if the view record in its own definition, i.e.
     * `view.$component`, holds `relativeContainer` - its template is then either that of its Single File Component, or
     * the markup held as `partialTemplate` in that record. The cutpoint of any layer's partial may be overridden by any
     * other layer through the view's merged member `partialTemplateLayers`, as
     * `partialTemplateLayers: {"layer.name": {relativeContainer: "after: .cutpoint"}}`.
     * @param {ComponentComputer} self - The component whose layers are inspected
     * @param {ComponentComputer} view - Its view, a `fluid.partialViewComponent`
     * @return {PartialContribution[]} The partial templates contributed by the component's layers
     */
    fluid.partialContributions = function (self, view) {
        const overrides = view.partialTemplateLayers || {};
        const contributions = self.$layers.map(layerName => {
            const layerRec = fluid.readLayer(layerName).get();
            const def = fluid.layerRecToUnavailable(layerRec) === null ? fluid.deSignal(layerRec.raw) : {};
            const ownView = def.view?.$component || {};
            const relativeContainer = overrides[layerName]?.relativeContainer ?? ownView.relativeContainer;
            const sfcTemplate = fluid.templateStore[layerName];
            const template = typeof(ownView.partialTemplate) === "string" ? fluid.parseTemplateMarkup(ownView.partialTemplate) :
                sfcTemplate && ownView.relativeContainer !== undefined ? sfcTemplate.get() : null;
            const isPartial = ownView.relativeContainer !== undefined || overrides[layerName] !== undefined;
            return isPartial ? {layerName, relativeContainer, template} : null;
        });
        return contributions.filter(contribution => contribution);
    };

    /**
     * Parse a cutpoint of the form `disposition: selector`
     * @param {String} relativeContainer - The cutpoint
     * @param {String} layerName - The layer contributing the partial, for error reporting
     * @return {Object|Unavailable} A record holding `disposition` and `selector`, or an unavailable value if the cutpoint
     * is malformed
     */
    fluid.parseCutpoint = function (relativeContainer, layerName) {
        const colPos = typeof(relativeContainer) === "string" ? relativeContainer.indexOf(":") : -1;
        const disposition = colPos === -1 ? null : relativeContainer.substring(0, colPos).trim();
        let togo;
        if (colPos === -1) {
            togo = fluid.unavailable(`Error in partial template for ${layerName}: cutpoint ${JSON.stringify(relativeContainer)} is not `
                + "of the form \"disposition: selector\"");
        } else if (!fluid.partialDispositions.includes(disposition)) {
            togo = fluid.unavailable(`Error in partial template for ${layerName}: Unrecognised disposition ${disposition} which should be `
                + "one of " + fluid.partialDispositions.join(", "));
        } else {
            togo = {disposition, selector: relativeContainer.substring(colPos + 1).trim()};
        }
        return togo;
    };

    /**
     * Composite one group of nodes of a partial template at a cutpoint within a template tree
     * @param {VNode} compositedTree - The tree being composited, whose nodes have their `parentNode` members assigned
     * @param {VNode[]} nodes - The nodes to be composited, as a group
     * @param {String} relativeContainer - The cutpoint, of the form `disposition: selector`
     * @param {String} layerName - The layer contributing the nodes, for error reporting
     * @param {Map<VNode, Object>} cursors - For each node which has received nodes after it or at its start, how many
     * it has received, so that later groups follow earlier ones in document order
     * @return {VNode|Unavailable} The composited tree, or an unavailable value describing why it could not be composited
     */
    fluid.compositeAtCutpoint = function (compositedTree, nodes, relativeContainer, layerName, cursors) {
        const cutpoint = fluid.parseCutpoint(relativeContainer, layerName);
        const matches = fluid.isUnavailable(cutpoint) ? [] : fluid.queryVTree(compositedTree, cutpoint.selector);
        let togo = compositedTree;
        if (fluid.isUnavailable(cutpoint)) {
            togo = cutpoint;
        } else if (matches.length !== 1) {
            togo = fluid.unavailable(`Error in partial template for ${layerName}: No exact match (${matches.length}) for selector ${cutpoint.selector}`);
        } else {
            const target = matches[0];
            const parentNode = target.parentNode;
            const {disposition} = cutpoint;
            const cursor = cursors.get(target) || {after: 0, first: 0};
            cursors.set(target, cursor);
            nodes.forEach(node => node.parentNode = ["first", "last"].includes(disposition) ? target : parentNode);
            if ((disposition === "first" || disposition === "last") && !target.children) {
                togo = fluid.unavailable(`Error in partial template for ${layerName}: Cannot composite into node matching ${cutpoint.selector} which is rendered by a subcomponent`);
            } else if (!parentNode && !["first", "last"].includes(disposition)) {
                togo = fluid.unavailable(`Error in partial template for ${layerName}: Cannot composite at ${disposition} the root of the template`);
            } else if (disposition === "before") {
                parentNode.children.splice(parentNode.children.indexOf(target), 0, ...nodes);
            } else if (disposition === "after") {
                parentNode.children.splice(parentNode.children.indexOf(target) + 1 + cursor.after, 0, ...nodes);
                cursor.after += nodes.length;
            } else if (disposition === "first") {
                target.children.splice(cursor.first, 0, ...nodes);
                cursor.first += nodes.length;
            } else if (disposition === "last") {
                target.children.push(...nodes);
            } else if (disposition === "replace") {
                parentNode.children.splice(parentNode.children.indexOf(target), 1, ...nodes);
            } else { // remove
                parentNode.children.splice(parentNode.children.indexOf(target), 1);
            }
        }
        return togo;
    };

    /**
     * Composite the partial templates contributed by a component's layers onto the tree of its template. Partial
     * templates are composited in order of the precedence of the layers contributing them, weakest first, and those
     * composited at the same cutpoint appear in that order in the document. Each top-level node of a partial template
     * is composited at the cutpoint of its layer, or at its own cutpoint if it bears one as `@relative`, e.g.
     * `<div @relative="after: @navbar">`. Since the selectors of later partials are matched against the tree composited
     * so far, a partial may designate nodes contributed by a weaker one.
     * @param {VNode} compositedTree - The tree of the component's template, whose nodes have their `parentNode` members
     * assigned, which will be modified
     * @param {ComponentComputer} self - The component whose layers contribute partial templates
     * @param {ComponentComputer} view - Its view, a `fluid.partialViewComponent`
     * @return {VNode|Unavailable} The composited tree, or an unavailable value describing why it could not be composited
     */
    fluid.compositePartials = function (compositedTree, self, view) {
        const cursors = new Map();
        return fluid.partialContributions(self, view).reduce((tree, {layerName, relativeContainer, template}) => {
            let togo = tree;
            if (fluid.isUnavailable(tree)) {
                togo = tree;
            } else if (fluid.isUnavailable(template)) {
                togo = template;
            } else if (template === null) {
                togo = fluid.compositeAtCutpoint(tree, [], relativeContainer, layerName, cursors);
            } else {
                const roots = fluid.copy(template).children.filter(child => !child.isComment && !(child.text !== undefined && fluid.isWhitespace(child.text)));
                const defaultGroup = roots.filter(root => !root.attrs?.["@relative"]);
                const ownGroups = roots.filter(root => root.attrs?.["@relative"]).map(root => {
                    const {"@relative": ownCutpoint, ...attrs} = root.attrs;
                    return {nodes: [{...root, attrs}], relativeContainer: ownCutpoint};
                });
                const groups = [...(defaultGroup.length > 0 ? [{nodes: defaultGroup, relativeContainer}] : []), ...ownGroups];
                togo = groups.reduce((acc, group) => fluid.isUnavailable(acc) ? acc :
                    fluid.compositeAtCutpoint(acc, group.nodes.map(node => fluid.assignVTreeParents(node, null)),
                        group.relativeContainer, layerName, cursors), tree);
            }
            return togo;
        }, compositedTree);
    };

    /**
     * Assign the `parentNode` member of every node in a tree, as required for matching selectors against it
     * @param {VNode} vnode - The root of the tree
     * @param {VNode|null} [parentNode] - The parent of the root
     * @return {VNode} The same tree
     */
    fluid.assignVTreeParents = function (vnode, parentNode = null) {
        vnode.parentNode = parentNode;
        if (vnode.children) {
            vnode.children.forEach(child => fluid.assignVTreeParents(child, vnode));
        }
        return vnode;
    };

    // Sort of hack to allow unprocessed part of vtree to form a template for a selfTemplated child component by removing
    // parentNode properties so it can be cloned.
    fluid.retemplatise = function (vnode) {
        delete vnode.parentNode;
        if (vnode.children) {
            vnode.children.forEach(fluid.retemplatise);
        }
        return vnode;
    };

    /**
     * Determine whether a member of a component is configured to hold a component list, i.e. holds a subcomponent
     * record with a `$for` member, as determined by the light merge of its contributions
     * @param {Shadow} shadow - The shadow of the component holding the member
     * @param {String} memberName - The name of the member
     * @return {Boolean} `true` if the member is configured to hold a component list
     */
    fluid.isComponentListMember = function (shadow, memberName) {
        const record = shadow.flatMerged.get()[memberName]?.$component;
        return record ? fluid.expandComponentContributions(record).forRecord !== undefined : false;
    };

    /**
     * Determine whether a member of a component which would hold a subcomponent has been removed by a stronger layer
     * holding `null` at it - see `fluid.collectComponentRecords`
     * @param {Shadow} shadow - The shadow of the component holding the member
     * @param {String} memberName - The name of the member
     * @return {Boolean} `true` if the member has been removed
     */
    fluid.isRemovedMember = function (shadow, memberName) {
        return shadow.flatMerged.get()[memberName] === null;
    };

    // The condition of an element bearing `@id` whose member has been removed, which is never rendered
    fluid.removedMemberCondition = fluid.cell(false, {name: "Removed member condition"});

    fluid.shadowsToRoot = function (shadow) {
        const togo = [];
        while (shadow) {
            togo.push(shadow);
            shadow = shadow.parentShadow;
        }
        return togo;
    };

    /**
     * Retrieves the `ownerDocument` associated with a given shadow component.
     *
     * @param {Shadow} shadow - The shadow object representing the component context.
     * @return {Document|undefined} The document object associated with the shadow's container, or `undefined` if no valid container is found.
     */
    fluid.findDocument = function (shadow) {
        // Search them from root downwards to increase chance of finding a concrete one first - we can't evaluate $compute records
        // by this route. In future components can start to evaluate (at least $computeds can) before layer is defined.
        const shadows = fluid.shadowsToRoot(shadow).reverse();
        const container = fluid.find(shadows, oneShadow => {
            const viewShadow = oneShadow.that && fluid.hasLayer(oneShadow.that, "fluid.viewComponent") ? oneShadow : fluid.viewShadowFor(oneShadow);
            if (viewShadow) {
                return viewShadow.that.targetContainer;
            } else {
                // Before a component's view exists, its container may be found in the configuration of its view,
                // and before a view is instantiated, in its own configuration
                const layers = (oneShadow.mergeRecords || []).map(mergeRecord => mergeRecord.layer).reverse();
                return fluid.find(layers, layer => {
                    const container = layer.view?.$component?.targetContainer ?? layer.container;
                    return fluid.isSignal(container) || fluid.isDOMNode(container) ? container : undefined;
                });
            }
        });
        return container ? fluid.deSignal(container).ownerDocument : undefined;
    };

    /**
     * Determine the component against which the references of a template rendered by a component's view are resolved.
     * This is the component itself, unless it is a `fluid.templateBlock` rendering the markup of an element bearing
     * `@if` or `@else` within another template, in which case it is the component whose template that is.
     * @param {ComponentComputer} self - The component whose view renders the template
     * @return {ComponentComputer} The component against which the template's references are resolved
     */
    fluid.templateScopeOf = function (self) {
        let shadow = self[$m];
        while (shadow.parentShadow && fluid.hasLayer(shadow.that, "fluid.templateBlock")) {
            shadow = shadow.parentShadow;
        }
        return shadow === self[$m] ? self : fluid.proxyMat(shadow.computer, shadow, []);
    };

    /**
     * Parse the condition of an element bearing `@if` in a template into a signal for its truth. The condition is an
     * expression as interpolated by `@{...}`, which may also be written enclosed in `@{` and `}` - a context reference,
     * a function call or a bare path - optionally preceded by `!` to negate it. An unavailable value is not taken as
     * false: the condition short-circuits, and is itself unavailable, whereupon the element is left as it stands - shown
     * if it was shown, and omitted if it was omitted - until the condition is known. A value pending, e.g. one fetched as
     * its component turns over, therefore neither removes the element nor inserts its alternative in the meantime
     * @param {String} condition - The value of the `@if` attribute
     * @param {Shadow} shadow - The shadow of the component against which the condition is resolved
     * @return {Signal<Boolean>} A signal for the truth of the condition, which is unavailable whilst its value is
     */
    fluid.parseBlockCondition = function (condition, shadow) {
        const trimmed = condition.trim();
        const negate = trimmed.startsWith("!");
        const body = (negate ? trimmed.substring(1) : trimmed).trim();
        const exp = body.startsWith("@{") && body.endsWith("}") ? body.substring(2, body.length - 1).trim() : body;
        const signal = fluid.templateTokenSignal(fluid.parseAtExpression(exp), shadow);
        return fluid.cell(undefined, {name: `@if condition ${condition} at path ${shadow.path}`}).computed(value => {
            const truthy = !!value;
            return negate ? !truthy : truthy;
        }, [signal], {mapArg: fluid.deproxyAndDesignal});
    };

    /**
     * Determine whether an element of a template bearing `@if` or `@else`, or omitted since its member is removed, is
     * absent from the rendered markup - see fluid.blockPresence
     * @param {VNode} vnode - The element
     * @return {Boolean} `true` if the element is absent
     */
    fluid.isAbsentBlock = function (vnode) {
        return vnode.presenceSignal !== undefined && !vnode.presenceSignal.get();
    };

    /**
     * Allocate the signal by which the rendering decides whether an element bearing `@if` or `@else` is present. Its
     * condition is unavailable whilst its value is - but the rendering of the template holding it must go on: an effect
     * which read the condition itself would be skipped whilst it was unavailable, so that a single condition pending,
     * e.g. as its component turns over, would hold up the rendering of the whole view, and with it the binding of every
     * element it renders afresh. The rendering therefore reads this free signal, which follows the condition whilst it
     * is known, and otherwise leaves the element as it stands - present if its block was shown when its condition was
     * last known
     * @param {Signal<Boolean>} condition - The element's condition, which may be unavailable
     * @param {Function} isShown - Returns `true` if the element's block was shown when its condition was last known
     * @return {Signal<Boolean>} A signal for whether the element is present, which is always available
     */
    fluid.blockPresence = function (condition, isShown) {
        return fluid.cell(undefined, {name: `presence for ${condition.name}`}).computed(value =>
            fluid.isUnavailable(value) ? isShown() : !!value, [condition], {isFree: true});
    };

    /**
     * Assign conditions to those of a list of sibling template nodes which bear `@if` or `@else`. An element bearing
     * `@else` takes the negation of the condition of the element bearing `@if` which precedes it, separated from it by
     * nothing but whitespace.
     * @param {VNode[]} children - The sibling nodes
     * @param {Shadow} shadow - The shadow of the component against which conditions are resolved
     */
    fluid.assignBlockConditions = function (children, shadow) {
        let lastCondition = null;
        children.forEach(child => {
            const attrs = child.attrs;
            if (attrs && "@if" in attrs) {
                lastCondition = fluid.parseBlockCondition(attrs["@if"], shadow);
                child.blockCondition = lastCondition;
                child.blockKind = "if";
            } else if (attrs && "@else" in attrs) {
                if (lastCondition === null) {
                    fluid.fail(`Element <${child.tag}> bearing @else in template at path ${shadow.path} does not follow an element bearing @if`);
                }
                child.blockCondition = fluid.mapSignal(lastCondition, value => !value);
                child.blockKind = "else";
                lastCondition = null;
            } else if (child.text === undefined || !fluid.isWhitespace(child.text)) {
                lastCondition = null;
            }
        });
    };

    /**
     * Convert the attributes of an element into the form of its DOM `dataset` - the values of its `data-` attributes
     * keyed by the camel-cased remainder of their names
     * @param {Object<String, String>} attrs - The attributes of the element
     * @return {Object<String, String>} The element's data attributes in the form of its dataset
     */
    // The attribute of an island's element, or of an element booting itself, holding the potentia of its component as
    // JSON - e.g. a widget's settings and state, written into content as
    //     <div fluid-layers="fluid.demos.counter" fluid-potentia='{"count": 3}'></div>
    // A nested component's potentia is held at its member as a `$component` record, as in any layer, so that one JSON
    // object holds what a PTF document holds in its potentia parts. Its member `$live` holds what PTF's live parts hold -
    // the values written into the live layers of the component and of those beneath it, by path, e.g.
    // `{"/": {"state": {"count": 4}}, "/inner": {"note": "edited"}}` - which are written once the component is first
    // made, as PTF writes them - see fluid.ptf.islandFromParts and fluid.ptf.islandPotentia. It is an
    // attribute rather than a child, since the island's own rendering replaces the element's children but keeps its
    // attributes, so that it survives in markup rendered statically, and across re-renders
    fluid.potentiaAttribute = "fluid-potentia";

    /**
     * Parse the text of a potentia attribute. One which does not parse, or does not hold an object, yields an
     * unavailable value at `potentiaError`, so that the island renders and reports what is wrong with it
     * @param {String} [text] - The attribute's text
     * @return {Object} The potentia, less any `$layers`, which the element's `fluid-layers` names - empty if there is no
     * attribute
     */
    fluid.parsePotentiaText = function (text) {
        let togo = {};
        if (text !== undefined && text !== null) {
            try {
                const parsed = JSON.parse(text);
                if (fluid.isPlainObject(parsed, true)) {
                    const {$layers, ...rest} = parsed; // eslint-disable-line no-unused-vars
                    togo = rest;
                } else {
                    togo = {potentiaError: fluid.unavailable("The potentia of an island must be a JSON object", "error")};
                }
            } catch (error) {
                togo = {potentiaError: fluid.unavailable("The potentia of an island is not valid JSON: " + error.message, "error")};
            }
        }
        return togo;
    };

    /**
     * Find what an element configures its component with - its `data-` attributes as `dataset`, and its potentia
     * attribute - as an island's element and an element booting itself both do
     * @param {Object<String, String>} attrs - The element's attributes
     * @return {Object} The potentia, with `dataset`
     */
    fluid.attrsToPotentia = function (attrs) {
        const {$live, ...potentia} = fluid.parsePotentiaText(attrs[fluid.potentiaAttribute]); // eslint-disable-line no-unused-vars
        return {...potentia, dataset: fluid.attrsToDataset(attrs)};
    };

    /**
     * The text of the interior of an element as its markup was written, e.g. the code of a sample written as
     *     <pre fluid-layers="my.codeBox">const a = 1;</pre>
     * The text of its descendants in order, less comments, without a newline beginning or ending it, which an author
     * writes to put the text on lines of its own. Given to the component an island or an element booting itself boots,
     * as its member `interiorText` - an argument written as the element's content, as its potentia is written as an
     * attribute. Markup within the interior is reduced to its text - see fluid.potentiaAttribute
     * @param {VNode[]} children - The children of the element as written
     * @return {String} The text of its interior, "" if it has none
     */
    fluid.interiorText = function (children) {
        const textOf = vnode => vnode.isComment ? "" : vnode.text !== undefined ? (fluid.isSignal(vnode.text) ? "" : vnode.text) :
            (vnode.children || []).map(textOf).join("");
        return (children || []).map(textOf).join("").replace(/^\r?\n/, "").replace(/\r?\n[ \t]*$/, "");
    };

    /**
     * The interior of an element booting itself, as its markup was written - see fluid.interiorText. An element
     * rendered by a static build, e.g. by Infusion's hydrate.js, holds what was rendered into it rather than what was
     * written, which its hydration record, `data-fluid-hydrated`, keeps - see fluid.recordSourceDocument
     * @param {Element} element - The element
     * @return {String} The text of its interior
     */
    fluid.elementInteriorText = function (element) {
        const record = element.getAttribute("data-fluid-hydrated");
        let children;
        if (record && record.startsWith("{")) {
            children = fluid.parseHTMLToTree(JSON.parse(record).html, {fragment: true, skipWhitespace: false}).children;
        } else {
            children = [...element.childNodes].map(fluid.domToVDom).filter(child => child);
        }
        return fluid.interiorText(children);
    };

    /**
     * Find the live values an element's potentia attribute holds - see fluid.potentiaAttribute
     * @param {Object<String, String>} attrs - The element's attributes
     * @return {Object<String, Object>|null} The values to be written, by the path of the component holding them as PTF
     * names it, e.g. "/inner", or null if there are none
     */
    fluid.attrsToLive = function (attrs) {
        const live = fluid.parsePotentiaText(attrs[fluid.potentiaAttribute]).$live;
        return fluid.isPlainObject(live, true) && Object.keys(live).length > 0 ? live : null;
    };

    /**
     * Write the live values of an island, or of an element booting itself, into its component and those beneath it,
     * once it is available - as PTF writes a document's live parts, without recording them as the user's edits. PTF
     * is loaded after this file, and is required only by a page whose islands hold live values
     * @param {fluid.component} that - The component
     * @param {Object<String, Object>} live - The values, as found by fluid.attrsToLive
     * @return {Promise} Resolves once written
     */
    fluid.writeElementLive = function (that, live) {
        return fluid.ptf.applyParts(that, Object.entries(live).map(([filename, values]) =>
            ({kind: "live", contentType: "application/json", filename, body: JSON.stringify(values)})));
    };

    /**
     * Read the attributes of an element as a plain object
     * @param {Element} element - The element
     * @return {Object<String, String>} Its attributes, by name
     */
    fluid.elementAttrs = element => Object.fromEntries([...element.attributes].map(attr => [attr.name, attr.value]));

    fluid.attrsToDataset = function (attrs) {
        const entries = Object.entries(attrs || {}).filter(([key]) => key.startsWith("data-"))
            .map(([key, value]) => [key.substring(5).replace(/-([a-z])/g, (match, letter) => letter.toUpperCase()), value]);
        return Object.fromEntries(entries);
    };

    /**
     * Withdraw the template record pushed to a child component by the template of its parent, if the child exists. A
     * child configured by nothing else, e.g. an anonymous `fluid.templateBlock`, is then destroyed.
     * @param {Shadow} parentShadow - The shadow of the parent component
     * @param {String} memberName - The member name of the child
     */
    fluid.withdrawTemplateRecord = function (parentShadow, memberName) {
        if (parentShadow.childComponents[memberName]) {
            fluid.pushPotentia(parentShadow, memberName, [{mergeRecordType: "template"}]);
        }
    };

    /**
     * @typedef {Object} TemplateSlot
     * @property {String} viewLayer - The layer of the view the slot's record configures
     * @property {Cell|Object} container - The view's targetContainer - a cell relaying the element of the slot's current
     * vnode, or the unavailable value marking a fragment slot
     * @property {Cell|Object|null} containerSource - The element signal of the vnode the container currently relays
     * @property {Cell<VNode>} parentTemplate - The markup found at the slot in the parent's template
     * @property {MergeRecord} record - The template record pushed to the slot's component
     */

    /**
     * Find, or else allocate, the stable template record of a slot designated by `@id` in a template - the same record
     * is pushed to the slot's component by every activation of the template, so that a rerendering of the template
     * which leaves the slot unchanged leaves the component's potentia unchanged too, and the component, and everything
     * beneath it, neither remerges nor turns over - see fluid.isSamePotentia. What varies between activations is held
     * in the record's cells - the element of the slot's current vnode, relayed into its container, and the slot's
     * markup, which is set only if it differs structurally from what it was.
     * @param {Shadow} shadow - The shadow of the component holding the slot's component
     * @param {String} idValue - The member name of the slot's component, as written in `@id`
     * @param {String} viewLayer - The layer of the view the record configures
     * @param {Cell|Object} containerSource - The element signal of the slot's vnode, or the unavailable value marking a
     * fragment slot
     * @param {VNode} parentTemplate - The markup found at the slot
     * @return {TemplateSlot} The slot
     */
    fluid.templateSlotRecord = function (shadow, idValue, viewLayer, containerSource, parentTemplate) {
        const slots = shadow.templateSlots ||= Object.create(null);
        const relayed = fluid.isSignal(containerSource);
        let slot = slots[idValue];
        if (!slot || slot.viewLayer !== viewLayer || relayed !== fluid.isSignal(slot.container)) {
            const container = relayed ? fluid.cell(undefined, {name: `container of template slot ${idValue} at path ${shadow.path}`}) : containerSource;
            const parentTemplateCell = fluid.cell(parentTemplate, {name: `parentTemplate of template slot ${idValue} at path ${shadow.path}`});
            slot = slots[idValue] = {
                viewLayer,
                container,
                containerSource: null,
                parentTemplate: parentTemplateCell,
                record: {
                    mergeRecordType: "template",
                    layer: {
                        $layers: "fluid.component",
                        view: {
                            $component: {
                                $layers: viewLayer,
                                targetContainer: container,
                                parentTemplate: parentTemplateCell
                            }
                        }
                    }
                }
            };
        } else if (!fluid.vTreeEquals(slot.parentTemplate._value, parentTemplate)) {
            slot.parentTemplate.set(parentTemplate);
        }
        if (relayed && slot.containerSource !== containerSource) {
            if (slot.containerSource) {
                slot.container.computed(null, [slot.containerSource]);
            }
            slot.container.computed(element => element, [containerSource], {isFree: true});
            slot.containerSource = containerSource;
        }
        return slot;
    };

    /**
     * Determine whether two trees of markup, as found in templates, are structurally equal - the same tags, text and
     * attributes, with equal children in the same order
     * @param {VNode} a - The first tree
     * @param {VNode} b - The second tree
     * @return {Boolean} `true` if the trees are equal
     */
    fluid.vTreeEquals = function (a, b) {
        let togo;
        if (a === b) {
            togo = true;
        } else if (!a || !b || typeof(a) !== "object" || typeof(b) !== "object") {
            togo = false;
        } else {
            const aChildren = a.children || [], bChildren = b.children || [];
            togo = a.tag === b.tag && a.text === b.text && fluid.shallowEquals(a.attrs || {}, b.attrs || {})
                && aChildren.length === bChildren.length && aChildren.every((child, i) => fluid.vTreeEquals(child, bChildren[i]));
        }
        return togo;
    };

    /**
     * Process a vTree to parse text and attribute templates, creating effects to bind to markup during the later renderView stage.
     *
     * Template references, e.g. to `{self}`, are resolved in the context of the view's parent, since a template has no
     * reason to refer to the view machinery which renders it.
     *
     * Nodes marked `verbatim`, as parsed by `fluid.parseVerbatimMarkup`, are not scanned for bindings, but any element
     * among them bearing `fluid-layers` is an island - it is rendered by a child component of `self` bearing those
     * layers, whose member `dataset` holds the element's `data-` attributes. Its member is named by its `fluid-id`, or
     * else allocated in order, e.g. "island-1". An element of the template itself bearing `fluid-layers` is an island
     * too, named by its `fluid-id` or else for its first layer - see `allocateTemplateIsland`.
     *
     * An element bearing `@if` (or `@else`, following one bearing `@if`) is rendered only whilst its condition holds,
     * by a child component of `self` which exists only whilst it does - see `fluid.templateBlock`. An element bearing
     * `@id` whose member has been removed by a layer holding `null` is likewise omitted, and allocates no component.
     *
     * @param {VNode} vtemplate - The vTree representing the template which will be parsed
     * @param {ComponentComputer} self - The component whose view renders the template, which receives any components
     * allocated for conditional elements and islands
     * @param {ComponentComputer} view - The view subcomponent of `self` which will render the template, and which holds
     * its configuration and the effects binding it to markup
     * @param {ComponentComputer} [scope] - The component in the context of which template references are to be parsed,
     * and which receives the subcomponents designated by `@id` - by default, `self`
     * @return {VNode} The processed vTree with rendered text and attributes.
     */
    fluid.activateTemplate = function (vtemplate, self, view, scope = self) {
        const shadow = scope[$m];
        const selfShadow = self[$m];
        const viewShadow = view[$m];
        // Awful hack to get around surplus notification problem for now - the reference is resolved once, from the first
        // template activated
        const filteringRef = fluid.templateFilterRef || (fluid.templateFilterRef = fluid.fetchContextReference("{fluid.templateFilter}.filtering", shadow));
        const filtering = fluid.deSignal(filteringRef);

        // Add dependency on turnover since will affect partial template contingent, etc.
        shadow.flatMerged.get();

        const templateEffects = viewShadow.frameworkEffects.templateEffects = viewShadow.frameworkEffects.templateEffects || [];
        // Names of the members of self allocated for conditional elements and islands by this activation
        const jointNames = [];
        const jointCounts = {};
        // Names of the members designated by @id whose elements are omitted by this activation since they are removed
        const removedNames = [];
        const allocateJointName = kind => `${kind}-${jointCounts[kind] = (jointCounts[kind] || 0) + 1}`;

        /**
         * Allocate the child component of `self` rendering an element of the template which bears `@if` or `@else`.
         * Unless the element also bears `@id`, the child is an anonymous `fluid.templateBlock`. The element is omitted
         * from the rendered markup whilst its condition is false.
         * @param {VNode} vnode - The element
         */
        function allocateTemplateBlock(vnode) {
            const idValue = vnode.attrs["@id"];
            const memberName = idValue || allocateJointName(vnode.blockKind);
            const parentTemplate = {
                tag: vnode.tag,
                attrs: fluid.filterObjKeys(vnode.attrs, key => key !== "@if" && key !== "@else" && key !== "@id"),
                children: vnode.children.map(fluid.retemplatise)
            };
            vnode.elementSignal ||= fluid.cell(fluid.unavailableElement, {name: `Element signal for vnode ${vnode._id}`});
            const view = {
                $component: {
                    targetContainer: vnode.elementSignal,
                    // Held in a cell, as by fluid.templateSlotRecord, since the markup is not configuration - were it
                    // supplied bare it would be expanded as such, and an attribute of the element whose value begins
                    // with "{", e.g. the handler of @onclick="{self}.hit()", would be resolved as a reference
                    parentTemplate: fluid.cell(parentTemplate, {name: `parentTemplate of template block ${memberName} at path ${shadow.path}`})
                }
            };
            // An element bearing @id renders its member just as it would without @if - otherwise its markup is
            // rendered by an anonymous block, against our scope
            const templateRecord = {
                mergeRecordType: "template",
                layer: idValue ? {
                    $layers: "fluid.component",
                    view: {$component: {...view.$component, $layers: "fluid.viewComponent"}}
                } : {
                    $layers: "fluid.templateBlock",
                    view
                }
            };
            delete vnode.children;
            vnode.attrs = {};
            vnode.ifSignal = vnode.blockCondition;
            vnode.blockKey = memberName;
            const pushShadow = idValue ? shadow : selfShadow;
            // Whether each block was shown when its condition was last known, keyed by member - held on the shadow
            // rather than the vnode, since a fresh activation of the template, e.g. as the component turns over, makes
            // fresh vnodes whilst the block's member, and its element, remain
            const shownBlocks = pushShadow.shownBlocks ||= Object.create(null);
            vnode.presenceSignal = fluid.blockPresence(vnode.ifSignal, () => !!shownBlocks[memberName]);
            const blockEffect = fluid.cell.effect(function () {
                const condition = vnode.ifSignal.get();
                let togo;
                if (fluid.isUnavailable(condition)) {
                    // Whilst the condition is unavailable the block is left as it stands - see fluid.parseBlockCondition.
                    // The effect returns the condition, so that whilst it is pending the effect is pending too, holding
                    // open the fit in which it was pulled - fluid.cell.settle, and hence a static rendering, then waits
                    // for it, rather than finding the graph settled with the element's fate undecided
                    togo = condition;
                } else {
                    shownBlocks[memberName] = !!condition;
                    if (condition) {
                        fluid.pushPotentia(pushShadow, memberName, [templateRecord]);
                    } else {
                        fluid.withdrawTemplateRecord(pushShadow, memberName);
                    }
                }
                return togo;
            }, [], {name: `@${vnode.blockKind} block effect for member ${memberName} at path ${pushShadow.path}`});
            blockEffect.$variety = "templateBlock";
            templateEffects.push(blockEffect);
            if (!idValue) {
                jointNames.push(memberName);
            }
        }

        /**
         * Omit from the rendered markup an element bearing `@id` whose member has been removed by a stronger layer
         * holding `null`, as for an element bearing `@if` whose condition is false. Any component left by a previous
         * activation's template record for the member is destroyed.
         * @param {VNode} vnode - The element
         */
        function omitRemovedMember(vnode) {
            const memberName = vnode.attrs["@id"];
            delete vnode.children;
            vnode.attrs = {};
            vnode.ifSignal = fluid.removedMemberCondition;
            vnode.presenceSignal = fluid.removedMemberCondition;
            vnode.blockKey = memberName;
            removedNames.push(memberName);
            const withdrawEffect = fluid.cell.effect(function () {
                fluid.withdrawTemplateRecord(shadow, memberName);
            }, [], {name: `Removed member effect for member ${memberName} at path ${shadow.path}`});
            templateEffects.push(withdrawEffect);
        }

        /**
         * Allocate the child component of `self` rendering an island - an element bearing `fluid-layers`, within verbatim
         * markup or a template
         * @param {VNode} vnode - The element bearing `fluid-layers`
         * @param {String} [givenName] - The child's member name - by default, its `fluid-id`, or else one allocated in
         * order, e.g. "island-1"
         */
        function allocateIsland(vnode, givenName) {
            const layers = vnode.attrs["fluid-layers"].split(/\s+/).filter(layer => layer);
            const memberName = givenName || vnode.attrs["fluid-id"] || allocateJointName("island");
            const parentTemplate = {
                tag: vnode.tag,
                attrs: {...vnode.attrs},
                children: vnode.children.map(fluid.retemplatise),
                verbatim: true
            };
            vnode.elementSignal ||= fluid.cell(fluid.unavailableElement, {name: `Element signal for vnode ${vnode._id}`});
            delete vnode.children;
            // As for a slot bearing @id, the element is written both by the verbatim markup and by the root of the
            // island's own template, elided onto it - so that what the island's root wrote, e.g. into markup claimed
            // from a static build, is not taken as the markup's and removed - see fluid.patchAttrs
            vnode.isTemplateSlot = true;
            vnode.isIsland = true;
            // What the element configures the island with beyond its layers - see fluid.potentiaAttribute
            const potentia = fluid.attrsToPotentia(vnode.attrs);
            const interiorText = fluid.interiorText(parentTemplate.children);
            const live = fluid.attrsToLive(vnode.attrs);
            // Live values are written only into an island made afresh - one which outlives its markup's re-rendering
            // keeps what has been written into it since
            const existed = !!selfShadow.childComponents[memberName];
            fluid.pushPotentia(selfShadow, memberName, [{
                mergeRecordType: "template",
                layer: {
                    interiorText,
                    ...potentia,
                    $layers: ["fluid.component", ...layers],
                    view: {
                        ...potentia.view,
                        $component: {
                            ...potentia.view?.$component,
                            $layers: "fluid.viewComponent",
                            targetContainer: vnode.elementSignal,
                            parentTemplate
                        }
                    }
                }
            }]);
            if (live && !existed) {
                const child = selfShadow.childComponents[memberName];
                if (child) {
                    fluid.writeElementLive(fluid.proxyMat(child.computer, child, []), live);
                }
            }
            jointNames.push(memberName);
        }

        // The members allocated for the islands of the template, as against verbatim markup - see allocateTemplateIsland
        const templateIslandNames = new Set();

        /**
         * Allocate the child component of `self` rendering an element of a template bearing `fluid-layers` - named by
         * its `fluid-id`, or else for its first layer, e.g. "historyChart" for "energy.historyChart", so that its name
         * is stable however the template changes, and the PTF parts of its state are found again. Unlike a member
         * holding a `$component` record placed by `@id`, it is not declared by a layer, so no layer can remove it with
         * `null`. An element bearing both `@id` and `fluid-layers`, or naming a member already named by another, is an
         * error, and is rendered as plain markup
         * @param {VNode} vnode - The element
         */
        function allocateTemplateIsland(vnode) {
            const layers = vnode.attrs["fluid-layers"].split(/\s+/).filter(layer => layer);
            const memberName = vnode.attrs["fluid-id"] || fluid.layerMemberName(layers[0] || "");
            if (vnode.attrs["@id"] || !memberName || templateIslandNames.has(memberName)) {
                const why = vnode.attrs["@id"] ? "bears both @id and fluid-layers - place a component by one or the other" :
                    !memberName ? "names no layer in its fluid-layers" :
                        "names the member " + memberName + ", as another element of the template does - give each its own fluid-id";
                fluid.log(fluid.logLevel.FAIL, `Error in template of component at path ${selfShadow.path}: an element ${why}`, vnode);
                if (vnode.children !== undefined) {
                    vnode.children = vnode.children.map(processVNode);
                }
            } else {
                templateIslandNames.add(memberName);
                allocateIsland(vnode, memberName);
            }
        }

        /**
         * Recursively processes a VNode by rendering any template strings found in its text or attributes
         * @param {VNode} vnode - The VNode to be processed.
         * @return {VNode} The processed VNode with rendered content in text and attributes.
         */
        function processVNode(vnode) {
            vnode.shadow = shadow;
            vnode._id = vnode._id || vnode_id++;
            if (vnode.text !== undefined) {
                if (!vnode.verbatim) {
                    const tokens = fluid.parseAtStringTemplate(vnode.text);
                    const rendered = fluid.renderComputedStringTemplate(tokens, shadow);
                    if (fluid.isSignal(rendered)) {
                        rendered.$source = vnode.text;
                    }
                    fluid.bindDomTokens(templateEffects, vnode, rendered, (node, text) => node.nodeValue = text);
                    Object.assign(vnode, {text: rendered});
                }
            } else if (vnode.verbatim) {
                if (vnode.attrs?.["fluid-layers"]) {
                    allocateIsland(vnode);
                } else if (vnode.children !== undefined) {
                    vnode.children = vnode.children.map(processVNode);
                }
            } else if (vnode.blockCondition) {
                allocateTemplateBlock(vnode);
            } else if (typeof(vnode.attrs?.["fluid-layers"]) === "string") {
                allocateTemplateIsland(vnode);
            } else if (vnode.attrs?.["@id"] && fluid.isRemovedMember(shadow, vnode.attrs["@id"])) {
                omitRemovedMember(vnode);
            } else {
                // Process id attribute first since it may cause others to be slung to another component
                const idValue = vnode.attrs?.["@id"];
                if (idValue) {
                    // The element's node is marked with its member's name, so that it can be removed should the member
                    // be removed - if it was removed by the previous activation, the element is inserted afresh
                    vnode.memberKey = idValue;
                    if ((viewShadow.removedMemberNames || []).includes(idValue)) {
                        vnode.blockKey = idValue;
                    }
                    // This effect binds to the DOM node, when it is disposed, will empty the component's template record.
                    // We likely don't want to use this in practice since a template update is going to update this live and
                    // we'd prefer to reuse whatever is in the DOM without tearing it down.
                    fluid.allocateVNodeEffect(vnode, vnode => {
                        const disposable = function () {
                            fluid.pushPotentia(shadow, idValue, [{mergeRecordType: "template"}]);
                        };
                        disposable.$variety = "$component";
                        const parentTemplate = {
                            tag: vnode.tag,
                            attrs: fluid.filterObjKeys(vnode.attrs, key => key !== "@id"),
                            children: vnode.children.map(fluid.retemplatise)
                        };
                        delete vnode.children;
                        vnode.attrs = fluid.filterObjKeys(vnode.attrs, key => !key.startsWith("@"));
                        // The element is written by two templates - this one, and the root of the child's, elided onto
                        // it - so that what it holds before this one first writes it is not taken as this one's - see
                        // fluid.patchAttrs
                        vnode.isTemplateSlot = true;

                        // The template record ensures that the child has a view, rendering into the container supplied
                        // here - if the child is a component list, its view renders its members' views in sequence. A
                        // <fluid-fragment> slot has no element - the child's view renders no container of its own, and
                        // its tree is spliced into ours in place of the slot by fluid.patchChildren
                        const isFragment = vnode.tag === fluid.fragmentSlotTag;
                        const viewLayer = fluid.isComponentListMember(shadow, idValue) ? "fluid.listViewComponent" : "fluid.viewComponent";
                        const slot = fluid.templateSlotRecord(shadow, idValue, viewLayer,
                            isFragment ? fluid.fragmentSlotContainer : vnode.elementSignal, parentTemplate);

                        const childShadow = fluid.pushPotentia(shadow, idValue, [slot.record]);
                        if (isFragment) {
                            vnode.fragmentOf = childShadow;
                        }
                        // Establish dependency on availability of child component so we re-render if its availability changes
                        childShadow.availableInstance.get();
                        return disposable;
                    });
                }
                fluid.each(vnode.attrs, (value, key) => {
                    fluid.processVNodeAttribute(vnode, value, key, shadow, templateEffects);
                });
                // Special marker put on the VNode by fluid.processVNodeAttribute for @class
                if (vnode["class"]) {
                    // Grab a reference to any source of classes before this node was signalised - a static class
                    // attribute, or one interpolating references, which is rendered here
                    const clazzAttr = vnode.attrs["class"];
                    const clazzSource = fluid.getSignalSource(clazzAttr) || "";
                    const allClass = fluid.cell(undefined, {name: `allClass computer for vnode ${vnode._id}`})
                        .computed( () => {
                            const classes = Object.entries(vnode["class"]).map( ([key, value]) => [key, fluid.deSignal(value)])
                                .filter(([, value]) => value && !fluid.isUnavailable(value))
                                .map(([key]) => key);
                            const renderedSource = fluid.isSignal(clazzAttr) ? fluid.deSignal(clazzAttr) : clazzSource;
                            return [fluid.isUnavailable(renderedSource) ? "" : renderedSource, ...classes].filter(clazz => clazz).join(" ");
                        });
                    allClass.$variety = "$allClass";
                    allClass.$source = clazzSource;
                    fluid.bindDomTokens(templateEffects, vnode, allClass, (node, text) => fluid.applyClassTokens(node, fluid.classWriterOf(vnode), text));
                    vnode.attrs["class"] = allClass;
                }
                if (vnode.children !== undefined) {
                    fluid.assignBlockConditions(vnode.children, shadow);
                    vnode.children = vnode.children.map(processVNode);
                }
            }
            return vnode;
        }

        const activateTemplate = tree => {
            fluid.disposeEffects(templateEffects);
            const togo = processVNode(tree);
            // TODO: In the end this will be done on parse of the SFC and folding its provenance onto the $imports layer property
            // TODO: This path is now broken - fluid.findDocument returns a signal and this function accepts a Document.
            // We can't actually asynchronise this here and this whole process of acquiring imports from template documents is broken
            // Use layer imports for now until we can have a big reform - either do this processing on parse, or attach machinery to templates directly etc.
            fluid.acquireLoadDirectives(fluid.findDocument(shadow), vtemplate);
            templateEffects.forEach(effect => effect.$site = self);
            // Destroy any conditional element or island allocated by a previous activation which is no longer in the template
            (viewShadow.templateJointNames || []).filter(name => !jointNames.includes(name)).forEach(name =>
                fluid.withdrawTemplateRecord(selfShadow, name));
            viewShadow.templateJointNames = jointNames;
            viewShadow.removedMemberNames = removedNames;
            return togo;
        };

        if (!vtemplate) {
            // TODO: looks like this can only occur through reference like {self}.parentTemplate which should produce unavailable by itself
            return fluid.unavailable("Template not configured");
        }

        const tree = fluid.copy(vtemplate);
        const useTree = fluid.effVTree(tree, view.elideParent);
        let compositedTree = fluid.assignVTreeParents(useTree);

        if (fluid.hasLayer(view, "fluid.partialViewComponent")) {
            compositedTree = fluid.compositePartials(compositedTree, self, view);
        }

        let togo;
        if (fluid.isUnavailable(compositedTree)) {
            togo = compositedTree;
        } else {
            // Currently returns its argument, but historical "tag-singularity" branch did funky stuff folding "virtual virtual DOM nodes" together
            const activatedTree = activateTemplate(compositedTree);

            const filteredTree = !fluid.isUnavailable(filtering) && filtering ? filteringRef.get().site.shadow.that.filterTemplate(activatedTree, self) : activatedTree;

            fluid.bindContainer(templateEffects, filteredTree, self, view);
            togo = filteredTree;
        }
        return togo;
    };

    fluid.unbindDom = function (/*vnode, element*/) {
        // Try to remove event listeners and the like?
    };

    /**
     * Binds a DOM element to a virtual node (VNode), setting up necessary bindings or effect handling.
     * If the VNode contains a signal, it will update its value with the provided element.
     * If it contains a set of binding functions, those functions will be invoked with the element.
     *
     * @param {VNode} vnode - The virtual node to bind the element to.
     * @param {HTMLElement} element - The DOM element to bind to the virtual node.
     */
    fluid.bindDom = function (vnode, element) {
        if (vnode.elementSignal) {
            fluid.unbindDom(vnode, vnode.elementSignal._value);
            vnode.elementSignal.set(element);
        }
    };

    // The tag of a slot designating a subcomponent by @id which is rendered as the subcomponent's markup alone, with no
    // element of its own, e.g. a list of <link>s within <head> - <fluid-fragment @id="stylesheetTags">
    fluid.fragmentSlotTag = "fluid-fragment";

    // The container of the view of a subcomponent rendered into a <fluid-fragment> slot, which renders nothing itself
    fluid.fragmentSlotContainer = fluid.unavailable({cause: "View rendered into a fragment slot by its parent", variety: "config"});

    /**
     * Expand a vnode for patching - a <fluid-fragment> slot is replaced by the nodes of the tree currently rendered by
     * the view of its subcomponent, which are thereby patched as children of the slot's parent. A view whose root is
     * elided contributes that root; a list view, or one whose root is not elided, contributes its root's children.
     * Whilst the subcomponent's tree is unavailable, the slot contributes nothing. Any other vnode is returned as is.
     * @param {VNode} vnode - The vnode
     * @return {VNode[]} The vnodes to be patched in its place
     */
    fluid.expandFragmentSlot = function (vnode) {
        let togo;
        if (vnode.fragmentOf) {
            const tree = fluid.deSignal(fluid.getForComponent(vnode.fragmentOf, ["view", "vTree"]));
            togo = !tree || fluid.isUnavailable(tree) ? [] : fluid.isTemplateRootTag(tree.tag) ? tree.children : [tree];
        } else {
            togo = [vnode];
        }
        return togo;
    };

    /**
     * Cause the attributes of the supplied DOM node to agree with the `attrs` member of the supplied VNode. Any
     * attributes in its `defaultAttrs` member are applied only if the node does not already have them.
     *
     * @param {VNode} vnode - The VNode whose attributes are to be applied
     * @param {HTMLElement} element - The DOM node whose attributes are to be patched
     * @param {Boolean} isRoot - `true` if this rendering is of a container root - if so, this will skip deleting mismatching attributes
     */
    fluid.patchAttrs = function (vnode, element, isRoot) {
        // The attributes of a container are written both by the template in which it appears, e.g. as an element
        // bearing @id, and by the root of the template rendered into it. Each removes only those attributes which it
        // wrote itself and no longer writes, recorded as flJointAttrs and flRootAttrs respectively. The class attribute
        // is instead the union of the classes each writes - see fluid.applyClassTokens
        const classValue = vnode.attrs?.["class"] ?? vnode.defaultAttrs?.["class"];
        // Whether the element is claimed from earlier markup is decided now, before its children are rendered
        fluid.initClassWriters(element, isRoot ? "root" : "joint");
        // A bound class is written by its own effect, allocated in fluid.activateTemplate
        if (!fluid.isSignal(classValue)) {
            fluid.applyClassTokens(element, isRoot ? "root" : "joint", classValue);
        }
        const owned = new Set([...Object.keys(vnode.attrs ?? {}), ...Object.keys(vnode.defaultAttrs ?? {}), "class"]);
        const ownedByOther = isRoot ? element.flJointAttrs : element.flRootAttrs;
        // An attribute is removed only if this writer wrote it before - not if it was written by some other agent, e.g. a
        // widget marking an element of the template. On the first patch of an element by the template in which it
        // appears, whatever it holds was written by that template, e.g. in markup claimed from a static build, since
        // an element created by rendering holds nothing until then - unless the element is the slot of a child, onto
        // which the root of the child's template is elided. Whatever such an element holds beyond what the template in
        // which it appears writes was written by the child's root, and is left for the root's own first patch, which
        // may come much later, e.g. once the child's template has loaded - so that the element keeps, meanwhile, what
        // a static build rendered of the child
        const previouslyWritten = attrName => isRoot ?
            element.flRootAttrs ? element.flRootAttrs.has(attrName) : !!element.flIsSlot :
            element.flJointAttrs ? element.flJointAttrs.has(attrName) : !element.flIsSlot;
        const removable = attrName => !owned.has(attrName) && !attrName.startsWith("data-fl-transient") && !ownedByOther?.has(attrName) &&
            previouslyWritten(attrName);
        for (let i = element.attributes.length - 1; i >= 0; i--) {
            const attrName = element.attributes[i].name;
            if (removable(attrName)) {
                fluid.applyAttr(element, attrName, null);
            }
        }
        for (const [key, value] of Object.entries(vnode.attrs ?? {})) {
            if (key !== "class" && !fluid.isSignal(value) && element.getAttribute(key) !== value) {
                fluid.applyAttr(element, key, value);
            }
        }
        // A default attribute is only written, and so only owned, if the element does not already have it
        const ownedDefaults = Object.keys(vnode.defaultAttrs ?? {}).filter(key =>
            !element.hasAttribute(key) || (isRoot ? element.flRootAttrs : element.flJointAttrs)?.has(key));
        for (const [key, value] of Object.entries(vnode.defaultAttrs ?? {})) {
            if (key !== "class" && !element.hasAttribute(key)) {
                fluid.applyAttr(element, key, value);
            }
        }
        const written = new Set([...Object.keys(vnode.attrs ?? {}), ...ownedDefaults]);
        if (isRoot) {
            element.flRootAttrs = written;
        } else {
            element.flJointAttrs = written;
        }
    };

    // The writers of an element's classes, in the order in which their classes appear in its class attribute - the
    // template in which the element appears, and the root of any template elided onto it
    fluid.classWriters = ["joint", "root"];

    /**
     * Determine which of the writers of an element's classes a VNode is - see `fluid.applyClassTokens`
     * @param {VNode} vnode - The VNode
     * @return {String} "root" if the VNode is the root of a template rendered onto the element, otherwise "joint"
     */
    fluid.classWriterOf = vnode => vnode.renderedAsRoot ? "root" : "joint";

    // Split a class attribute into its classes
    fluid.classTokens = value => (value ?? "").split(/\s+/).filter(token => token);

    /**
     * Begin tracking the writers of an element's classes, on the first occasion that one of them renders it, before its
     * children are rendered - see `fluid.applyClassTokens`
     * @param {Element} element - The element
     * @param {String} writer - The writer which is rendering it, one of `fluid.classWriters`
     */
    fluid.initClassWriters = function (element, writer) {
        if (!element.flClassWriters) {
            const tokens = fluid.classTokens;
            const current = tokens(element.getAttribute("class"));
            element.flClassWriters = {};
            // A container which already holds markup when the template rendered into it first writes it was rendered
            // earlier from that template, e.g. by a static build - its children are claimed by position, and its
            // classes likewise were written by its templates, apart from any recorded as its own. Since its attributes
            // are written before its children, a fresh container holds none at this point
            const claimed = writer === "root" && element.children.length > 0;
            const own = new Set(tokens(element.getAttribute(fluid.ownClassAttribute)));
            element.flClassPrior = new Set(current.filter(token => !own.has(token)));
            element.flClassClaimed = claimed;
            if (writer === "root" && !claimed && current.length > 0) {
                // The classes of a fresh container which the template rendered into it did not write, e.g. those of an
                // element booted by fluid-layers, are recorded, so that they survive as its own should the rendered
                // markup be written by a static build and claimed later
                element.setAttribute(fluid.ownClassAttribute, current.join(" "));
            }
        }
    };

    /**
     * Write the classes which one writer contributes to an element's class attribute. An element serving as the
     * container of a view whose template's root is elided onto it is written by two templates - its own as the
     * element bearing @id in its parent's template, and the template rendered into it. Either may re-render without
     * the other, in either order, so rather than each writing the whole attribute, each contributes a set of classes,
     * and the attribute holds their union. A writer removes only those of its classes which it no longer writes, and
     * which no other writer holds. Classes written by no template, e.g. added by a widget, are kept, after the written
     * ones, which appear in the order of `fluid.classWriters` - so the attribute is the same whatever the order in which
     * the writers rendered, and whether a writer renders before or after another agent adds a class.
     * An element claimed from existing markup, e.g. rendered by a static build, records no writers - the classes it
     * holds are taken to have been written by the templates which are about to render it once the template in which it
     * appears has written it, and are then dropped unless written again. Likewise for the container of a free
     * component, e.g. one booted by `fluid-layers`, which already holds markup when the template rendered into it
     * first writes it - apart from those classes recorded as its own in its `fluid-own-class` attribute. This is
     * written when a template first renders into a fresh container holding classes of its own, so that they survive
     * in the container's markup as written by a static build.
     * @param {Element} element - The element
     * @param {String} writer - The writer, one of `fluid.classWriters`
     * @param {String|null|undefined} text - The classes the writer contributes, separated by whitespace - none if absent
     */
    fluid.applyClassTokens = function (element, writer, text) {
        const tokens = fluid.classTokens;
        fluid.initClassWriters(element, writer);
        const current = tokens(element.getAttribute("class"));
        const writers = element.flClassWriters;
        writers[writer] = new Set(tokens(text));
        // The classes the element held before any writer wrote are taken to have been written by its templates, once
        // the template in which it appears has written it, or if it was claimed from earlier markup - or, for the slot
        // of a child, once the root of the child's template has written it, since they are then the root's, which the
        // template in which the slot appears, writing first, must not remove - see fluid.patchAttrs
        const priorWriter = element.flIsSlot ? writers.root : writers.joint;
        const previous = new Set([...(element.flClassWritten ?? []), ...(priorWriter || element.flClassClaimed ? element.flClassPrior : [])]);
        const written = new Set(fluid.classWriters.flatMap(oneWriter => [...(writers[oneWriter] ?? [])]));
        // Classes neither written now nor previously by any writer were added by some other agent
        const foreign = current.filter(token => !written.has(token) && !previous.has(token));
        // Classes of other agents follow those of the templates, since an agent adding a class with classList.add places
        // it last - so the attribute is in the same order whether or not a template writes after the agent has
        const updated = [...written, ...foreign].join(" ");
        element.flClassWritten = written;
        if (updated === "") {
            if (element.hasAttribute("class")) {
                element.removeAttribute("class");
            }
        } else if (element.getAttribute("class") !== updated) {
            element.setAttribute("class", updated);
        }
    };

    // The attribute recording the classes of the container of a free component which are its own rather than written by
    // the template rendered into it - see fluid.applyClassTokens
    fluid.ownClassAttribute = "fluid-own-class";

    fluid.vnodeToSegs = function (vnode) {
        // TODO: Extract path to root of template
        return ["$template", vnode.tag];
    };


    // Hack to assign ids to vnodes to ensure that their events get bound to container DOM nodes exactly once
    let vnode_id = 1;

    /**
     * Determine the key by which a vnode's node is matched up across renderings - the key of the list member whose
     * markup it is, or else the member held by an element bearing `@id`, or else the block of an element bearing `@if`.
     * A vnode with none of these is matched by position amongst its unkeyed siblings.
     * @param {VNode} vnode - The vnode
     * @return {String|undefined} Its key, if it has one
     */
    fluid.vnodeKey = function (vnode) {
        return typeof(vnode) === "string" ? undefined : vnode.listKey ?? vnode.memberKey ?? vnode.blockKey;
    };

    /**
     * Determine whether a node within an element is not ours to reconcile - one injected for a Single File Component,
     * e.g. its style, or a script booting the framework in a hydrated document.
     * @param {Node} node - The node
     * @return {Boolean} `true` if the node is to be left alone
     */
    fluid.isForeignFrameworkNode = function (node) {
        return fluid.isInjectedNode(node) || node.nodeType === 1 /* Node.ELEMENT_NODE */ && node.localName === "script" &&
            fluid.classifyScriptNode(node) === "framework";
    };

    /**
     * Align the nodes an element holds with the vnodes which are to be its children, in order - each vnode takes the
     * first node after that of the vnode before it which matches it, so that nodes inserted amongst those rendered from
     * the vnodes are passed over. Used on the first rendering of an element which already has children.
     * @param {Node[]} children - The nodes the element holds
     * @param {VNode[]} vchildren - The vnodes which are to be its children
     * @return {Array<Node|undefined>} For each vnode, the node aligned with it, or `undefined` if none is
     */
    fluid.alignChildNodes = function (children, vchildren) {
        let cursor = 0;
        return vchildren.map(vchild => {
            let found = cursor;
            while (found < children.length && !fluid.matchNodeToVNode(children[found], vchild)) {
                ++found;
            }
            let togo;
            if (found < children.length) {
                togo = children[found];
                cursor = found + 1;
            } else {
                togo = undefined;
            }
            return togo;
        });
    };

    /**
     * Match up the vnodes which are to be the children of an element with the nodes which it currently holds and which
     * may be reused for them, removing any others which this rendering owns. A rendering owns the nodes it created,
     * and, on the first rendering of an element which already has children, e.g. markup written by an earlier static
     * rendering, those which it claims from them. Any node which it does not own, e.g. one added by a widget loader or
     * browser extension, is left in place and alone. On the first rendering the markup is expected to have been
     * rendered from the same template, and its children are aligned with the vnodes in order - should every vnode find
     * its node, any other children were inserted by others, e.g. a stylesheet prepended to <head> by a widget's script,
     * and are left alone, as are nodes added later. Should any vnode find none, the markup differs from the template,
     * and its children are instead claimed by position, any left over removed. Thereafter, owned nodes are matched to
     * vnodes by key where they have one, so that a node is reused by the same list member or block however the list
     * is reordered or grows, and other nodes by position amongst the unkeyed ones.
     * @param {Element} element - The element whose children are being reconciled
     * @param {VNode[]} vchildren - The vnodes which are to be its children
     * @return {Array<Node|undefined>} For each vnode, the node to be reused for it, or `undefined` if one is to be created
     */
    fluid.assignChildNodes = function (element, vchildren) {
        const children = [...element.childNodes].filter(node => !fluid.isForeignFrameworkNode(node));
        let assigned;
        let owned;
        if (element.flPatched) {
            owned = children.filter(node => node.flOwned);
            const byKey = new Map();
            const unkeyed = [];
            owned.forEach(node => {
                if (node.flKey !== undefined) {
                    byKey.set(node.flKey, node);
                } else {
                    unkeyed.push(node);
                }
            });
            let unkeyedIndex = 0;
            assigned = vchildren.map(vchild => {
                const key = fluid.vnodeKey(vchild);
                let candidate;
                if (key !== undefined) {
                    candidate = byKey.get(key);
                    byKey.delete(key);
                } else {
                    candidate = unkeyed[unkeyedIndex++];
                }
                return candidate && fluid.matchNodeToVNode(candidate, vchild) ? candidate : undefined;
            });
        } else {
            // Claiming by position would put every node after one inserted amongst the markup to the wrong vnode - each
            // then rewritten, e.g. a <link> refetching its stylesheet under another href
            const aligned = fluid.alignChildNodes(children, vchildren);
            // An element rendering nothing has no markup of its own by which to tell others' - all is taken as stale
            if (vchildren.length > 0 && aligned.every(node => node)) {
                assigned = aligned;
                owned = aligned;
            } else {
                assigned = vchildren.map((vchild, i) => children[i] && fluid.matchNodeToVNode(children[i], vchild) ? children[i] : undefined);
                owned = children;
            }
        }
        const reused = new Set(assigned);
        owned.filter(node => !reused.has(node)).forEach(node => node.remove());
        return assigned;
    };

    /**
     * Place the nodes for the vnodes which are to be the children of an element into it in order, creating any which
     * are not to be reused, and patch each of them. Each node is placed after the node of its preceding sibling vnode,
     * moving it only if it is out of order, so that a node reused for a keyed vnode keeps its identity - e.g. a
     * stylesheet is not fetched again, nor a script run again. Nodes which the rendering does not own are not moved, and
     * nodes created are placed immediately after their predecessor, so that any nodes appended to the element by others,
     * e.g. injections into the head, remain after all of the rendering's own.
     * @param {Element} element - The element whose children are being reconciled
     * @param {VNode[]} vchildren - The vnodes which are to be its children
     * @param {Array<Node|undefined>} nodes - For each vnode, the node to be reused for it, as returned by
     * `fluid.assignChildNodes`
     */
    fluid.placeChildNodes = function (element, vchildren, nodes) {
        const placed = new Set(nodes.filter(node => node));
        // The canonizer of the view rendering into the element, should it declare one - see `canonizer` of fluid.viewComponent
        const canonizer = element.flCanonizer;
        let cursor = element.firstChild;
        vchildren.forEach((vchild, i) => {
            let node = nodes[i];
            if (!node) {
                node = fluid.nodeFromVNode(element.ownerDocument, vchild);
            }
            node.flOwned = true;
            node.flKey = fluid.vnodeKey(vchild);
            // Look past nodes we do not own up to the next of ours - if it is this node, it is already in order
            let probe = cursor;
            while (probe && probe !== node && !placed.has(probe)) {
                probe = probe.nextSibling;
            }
            if (probe !== node) {
                element.insertBefore(node, cursor);
            }
            cursor = node.nextSibling;
            if (nodes[i] && canonizer && fluid.isKeptAsItStands(canonizer, node, vchild)) {
                fluid.adoptAsRendered(node);
            } else {
                fluid.patchChildren(vchild, node);
            }
        });
    };

    /**
     * Determine whether a node reused for a vnode is to be kept as it stands rather than patched - whether its parent's
     * canonizer finds it equivalent to what the vnode renders, and the vnode binds nothing which patching would attach.
     * The rendering is then taken to hold already, up to the equivalence - a quotient lens's GetPut law: content which
     * an editor reads from a node, e.g. the markdown of a paragraph typed in place, rendered back onto it, leaves it
     * alone, with whatever the content cannot hold, e.g. the caret, or a space just typed. See
     * a-scratch/reports/lenses-and-the-lossy-complement.md
     * @param {Function} canonizer - Renders a node canonically, as a String, for comparison
     * @param {Node} node - The node as it stands
     * @param {VNode} vnode - The vnode it is reused for
     * @return {Boolean} `true` if it is to be kept as it stands
     */
    fluid.isKeptAsItStands = function (canonizer, node, vnode) {
        return node.nodeType === 1 && fluid.isInertVNode(vnode) &&
            canonizer(node) === canonizer(fluid.detachedNodeFromVNode(node.ownerDocument, vnode));
    };

    /**
     * Adopt a node kept as it stands, and all within it, as the rendering's own, since it is equivalent to what the
     * rendering would write - so that a later rendering reuses its nodes, and those who hold the rendered markup to what
     * the rendering made, e.g. fluid.blockEditor.sweepUnrendered, take them for its own, though the user or an editor
     * made them, e.g. the element wrapping a word made bold
     * @param {Node} node - The node kept
     */
    fluid.adoptAsRendered = function (node) {
        node.flOwned = true;
        if (node.nodeType === 1) {
            node.flPatched = true;
            [...node.childNodes].filter(child => !fluid.isForeignFrameworkNode(child)).forEach(fluid.adoptAsRendered);
        }
    };

    /**
     * Determine whether a vnode, and all beneath it, binds nothing - no element, island, interpolated text or attribute,
     * or slot - so that leaving it unpatched loses nothing but the writing of its markup
     * @param {VNode|String} vnode - The vnode
     * @return {Boolean} `true` if it binds nothing
     */
    fluid.isInertVNode = function (vnode) {
        return typeof(vnode) === "string" || !vnode.elementSignal && !vnode.isIsland && !vnode.fragmentOf && !vnode.isTemplateSlot &&
            !fluid.isSignal(vnode.text) && !vnode.boundAttrs &&
            Object.values(vnode.attrs || {}).every(value => typeof(value) === "string") &&
            (vnode.children || []).every(fluid.isInertVNode);
    };

    /**
     * Create the markup an inert vnode renders, detached from the document, for comparison
     * @param {Document} dokkument - The document to create it in
     * @param {VNode|String} vnode - The vnode, which binds nothing - see fluid.isInertVNode
     * @return {Node} The node
     */
    fluid.detachedNodeFromVNode = function (dokkument, vnode) {
        const node = fluid.nodeFromVNode(dokkument, vnode);
        if (typeof(vnode) !== "string" && vnode.text === undefined) {
            Object.entries(vnode.attrs || {}).forEach(([name, value]) => node.setAttribute(name, value));
            (vnode.children || []).forEach(child => node.appendChild(fluid.detachedNodeFromVNode(dokkument, child)));
        }
        return node;
    };

    // Helpful comparison: https://lazamar.github.io/virtual-dom/#applying-a-diff
    /**
     * Updates the DOM to match the given virtual node (VNode) structure.
     *
     * This function ensures that the provided `element` correctly reflects the structure
     * of `vnode.children`, updating, replacing, or removing child elements as necessary.
     *
     * @param {VNode} vnode - The virtual node representing the desired DOM structure.
     * @param {Node} element - The actual DOM element to be patched.
     * @param {Boolean} [isRoot] - `true` if this rendering is of a container root - if so, this will skip deleting mismatching attributes
     */
    fluid.patchChildren = function (vnode, element, isRoot = false) {
        // Recorded before binding, so that the effect binding any class of the node writes it as the same writer - see
        // fluid.classWriterOf
        vnode.renderedAsRoot = isRoot;
        // Recorded before any attribute or class is written - see fluid.patchAttrs and fluid.applyClassTokens
        if (vnode.isTemplateSlot) {
            element.flIsSlot = true;
        }
        // Recorded before its attributes are written, so that the document's self-boot never sees the island's
        // `fluid-layers` unrecorded - see fluid.islandElements
        if (vnode.isIsland) {
            fluid.islandElements.add(element);
        }
        fluid.bindDom(vnode, element); // Will assign to elementSignal and allocate binding effects
        if (vnode.text !== undefined && !fluid.isSignal(vnode.text) && vnode.text !== element.nodeValue) {
            element.nodeValue = vnode.text;
        }
        // A text node whose text interpolates values, e.g. "@{author.name}", is marked, so that an editor of what renders
        // it can tell it from text written literally in the template - see fluid.staticEditor's in-place framing
        // Its text as the template writes it, references and all, is recorded with it, and the range of the template's
        // text it was parsed from, so that the editor may find where in the template it is rendered from. The range
        // indexes the text the template was parsed from - for an SFC's <template>, the whole SFC - as it then stood
        if (vnode.text !== undefined) {
            element.flBound = fluid.isSignal(vnode.text);
            element.flTemplateText = element.flBound ? vnode.text.$source : vnode.text;
            element.flTemplateRange = vnode.start !== undefined && vnode.end !== undefined ? {start: vnode.start, end: vnode.end} : undefined;
            // The live references the text interpolates, in order - each a signal which `fluid.terminalSiteOf` traces to
            // the site holding its value, so that an editor may tell where the value is written
            element.flTemplateTokens = element.flBound ? vnode.text.$tokens.filter(token => !fluid.isPrimitive(token)) : undefined;
        }
        if (vnode.attrs !== undefined || vnode.defaultAttrs !== undefined) {
            fluid.patchAttrs(vnode, element, isRoot);
        }

        // It may be undefined because this is a joint to a subcomponent as applied in fluid.processAttributeDirective
        if (vnode.children !== undefined) {
            // An element bearing @if is omitted whilst its condition is false, and its node is then not reused
            const vchildren = vnode.children.filter(vchild => !fluid.isAbsentBlock(vchild)).flatMap(fluid.expandFragmentSlot);
            const nodes = fluid.assignChildNodes(element, vchildren);
            fluid.placeChildNodes(element, vchildren, nodes);
            element.flPatched = true;
            const boundValue = vnode.boundAttrs?.value;
            if (boundValue && element.localName === "select") {
                // Patching the options may have disturbed the value materialised onto them, so restore it
                fluid.cell.untracked(() => fluid.applyAttr(element, "value", fluid.deSignal(boundValue)));
            }
        }
    };

    /**
     * Renders a virtual DOM tree (VNode) into a container element.
     *
     * This function updates the container's contents to match the provided virtual tree.
     * If `elideParent` is true, the `vTree`'s children are grafted as children of the current container.
     *
     * @param {ComponentComputer} self - The view component which is rendering
     * @param {HTMLElement} container - The target DOM element where the virtual tree should be rendered.
     * @param {VNode} vTree - The virtual node representing the desired DOM structure.
     * @param {String|null} [canonizer] - The global name of the view's canonizer, if any - see `canonizer` of
     * fluid.viewComponent
     */
    fluid.renderView = function (self, container, vTree, canonizer) {
        fluid.allocateDomId(container);
        // Read by fluid.placeChildNodes as the container's children are placed
        container.flCanonizer = canonizer ? fluid.getGlobalValue(canonizer) : undefined;
        fluid.subscribeOutputDocumentInjections(self, container.ownerDocument);
        // console.log(`renderView beginning for ${self[$m].path} with vTree ${vTree._id} container `, container.flDomId);
        // A template whose root is a <fluid-fragment> slot, e.g. one rendering a list into the container with no element
        // of its own, renders the slot as the sole child of a root writing nothing to the container
        const root = vTree.tag === fluid.fragmentSlotTag ? {tag: vTree.tag, attrs: {}, children: [vTree]} : vTree;
        fluid.patchChildren(root, container, true);
    };

    /**
     * Disable any further rendering by a component's view, e.g. because its markup has been taken over by a widget
     * @param {ComponentComputer} self - The component whose rendering is to be disabled
     */
    fluid.disableRendering = function (self) {
        self.view.vTree = fluid.unavailable({cause: "Rendering is disabled", variety: "config"});
    };

    /**
     * Retrieve the cell holding the element onto which a view has rendered the root of its tree - unavailable until the
     * root has been patched onto it, which it is as the view renders, by fluid.bindContainer. Held by the view's shadow
     * rather than as a member: it is the machinery from which the view's `container` is published
     * @param {Shadow} viewShadow - The shadow of a view
     * @return {Cell<Element|Unavailable>} The cell holding the element once rendered
     */
    fluid.renderedElementCell = function (viewShadow) {
        return viewShadow.renderedElement ||= fluid.cell(fluid.unavailable({cause: "Component not rendered", variety: "config"}),
            {name: `Rendered element of view at path ${viewShadow.path}`});
    };

    /**
     * Determine whether a view has rendered its tree - e.g. one of a member of a list is rendered by the list, though it
     * has no target container of its own
     * @param {Shadow} viewShadow - The shadow of a view
     * @return {Boolean} `true` if the view's tree has been rendered onto an element
     */
    fluid.isViewRendered = viewShadow => !fluid.isUnavailable(fluid.renderedElementCell(viewShadow).get());

    /**
     * Choose the element a view publishes as its `container` - see fluid.viewComponent. This is the element once the
     * view's template has been rendered into it, so that whatever reaches into the view's markup does so only once it
     * is there. A view with no template, which never renders, e.g. one whose component reaches only the element itself,
     * publishes the element it was given at once. Whilst the view's template is pending, e.g. whilst the SFC holding it
     * loads, it publishes nothing.
     * @param {ComponentComputer} self - The view
     * @param {Element|Unavailable} targetContainer - The element the view renders into
     * @param {VNode|Unavailable} templateTree - The view's template
     * @return {Element|Unavailable} The element the view publishes as its container
     */
    fluid.publishedContainer = function (self, targetContainer, templateTree) {
        // Read within the computation, so that it is tracked as a dynamic source
        const rendered = fluid.renderedElementCell(self[$m]).get();
        return !fluid.isUnavailable(rendered) ? rendered :
            fluid.isConfigUnavailable(templateTree) && !fluid.isUnavailable(targetContainer) ? targetContainer : rendered;
    };

    // The view of a component, held as its subcomponent "view", which holds all of its view configuration, e.g. its
    // container and template, as well as all the machinery which renders it. A component acquires a view by writing a
    // record at view.$component holding this layer or one derived from it - the component itself bears no view layer.
    // The view renders its template into its container. References within the template are resolved in the context of
    // its parent, by fluid.activateTemplate
    fluid.def("fluid.viewComponent", {
        $layers: "fluid.component",
        elideParent: true,
        // If true, a template supplied as markup is taken verbatim - it is not scanned for bindings, may have any number
        // of top-level nodes, all of which are rendered within the container, and keeps its whitespace. Elements within
        // it bearing `fluid-layers` are rendered as islands - see fluid.activateTemplate
        verbatim: false,
        // The element the view renders into - e.g. the element bearing @id or @if in the parent's template, the element
        // bearing `fluid-layers` of an island, or the `container` argument of a free component's creator. A member of a
        // component list, rendered by the list rather than by its own view, has none
        targetContainer: fluid.unavailable({cause: "Container not specified", variety: "config"}),
        // The element holding the view's markup, once its template has been rendered into it - see
        // fluid.publishedContainer. Code reaching into the view's DOM, e.g. an effect drawing a chart into an element of
        // the template, waits on this - before the first rendering, which may claim markup rendered statically, whatever
        // is written into an element the template leaves empty is taken as stale. A view which writes its markup by
        // some other means than renderView patching its vTree publishes its targetContainer instead
        container: {
            $compute: {
                func: "fluid.publishedContainer",
                args: ["{self}", "{self}.targetContainer", "{self}.templateTree"],
                isFree: true
            }
        },
        // The markup at our container in our parent's template, supplied by the template record of a parent whose
        // template designates our container with @id
        parentTemplate: fluid.unavailable({cause: "No virtual DOM tree is configured", variety: "config"}),
        // A view with no template of its own renders the markup found at its container in its parent's template - for
        // example, once the $if of a conditional component has become false, and only its parent's template record remains
        templateTree: "$compute:fluid.placeholderTree({self}.parentTemplate)",
        vTree: "$compute:fluid.activateTemplate({self}.templateTree, {$parent}, {self})",
        // The global name of a function rendering a node canonically, as a String, for comparison. Should it be given, a
        // child of the container equivalent under it to what the template renders is kept as it stands rather than
        // patched, and adopted as the rendering's own - e.g. a block of content typed into in place, which its source
        // renders less faithfully than it is shown. See fluid.isKeptAsItStands. Null if every node is patched to its
        // rendering
        canonizer: null,
        renderView: "$effect:fluid.renderView({self}, {self}.targetContainer, {self}.vTree, {self}.canonizer)",
        $variety: "framework"
    });

    /**
     * Wrap the markup found at a view's container in its parent's template as a fragment, so that it is rendered onto
     * the container itself when the root of the tree is elided, as it is by default. The markup is marked as a
     * placeholder so that the container is rendered just as the parent's template has it, without a default id.
     * @param {VNode} parentTemplate - The markup found at the container in the parent's template
     * @return {VNode} A fragment holding the markup
     */
    fluid.placeholderTree = function (parentTemplate) {
        return {tag: "fragment", children: [{...parentTemplate, isPlaceholder: true}]};
    };

    /**
     * Forward any `container` supplied as an argument to a free component's creator function to the component's view,
     * as a courtesy to its callers. It becomes the view's `targetContainer`, the element the view renders into - see
     * fluid.viewComponent
     * @param {Object} argLayer - The user arguments
     * @return {Object} The upgraded user arguments
     */
    fluid.upgradeFreeComponentArgs = function (argLayer) {
        let togo;
        if (argLayer.container === undefined) {
            togo = argLayer;
        } else {
            const {container, ...rest} = argLayer;
            togo = {...rest, view: {...rest.view, $component: {...rest.view?.$component, targetContainer: container}}};
        }
        return togo;
    };

    /**
     * Retrieve the shadow of the view subcomponent of a component which has one
     * @param {Shadow} shadow - The shadow of a component
     * @return {Shadow|undefined} The shadow of the component's view, or `undefined` if it has none
     */
    fluid.viewShadowFor = function (shadow) {
        const viewShadow = shadow.childComponents?.view;
        return viewShadow?.that && fluid.hasLayer(viewShadow.that, "fluid.viewComponent") ? viewShadow : undefined;
    };

    /**
     * Retrieve the element holding the markup of a component's view - its view's `container`
     * @param {Shadow} shadow - The shadow of a component
     * @return {Element|Unavailable|undefined} The container, or an unavailable value if the component's view has not
     * rendered, or `undefined` if it has no view
     */
    fluid.containerFor = function (shadow) {
        const viewShadow = fluid.viewShadowFor(shadow);
        return viewShadow && fluid.deSignal(viewShadow.that.container);
    };

    // A self-templating component that uses the existing DOM document contents as its template
    fluid.def("fluid.selfTemplateRootViewComponent", {
        $layers: "fluid.viewComponent",
        templateContainer: fluid.unavailable({cause: "No template container is configured", variety: "config"}),
        targetContainer: "{self}.templateContainer",
        templateTree: {
            $bindable: {
                bind: "fluid.captureViewTemplate({self}.targetContainer)"
            }
        },
        elideParent: false,
        $variety: "framework"
    });

    fluid.captureViewTemplate = function (container) {
        return fluid.domToVDom(container);
    };

    // TODO: fold selfTemplateRootViewComponent and selfTemplateViewComponent together - requires advanced feature of reacting to whether
    // container was sourced as a direct user argument or from the templateRecord pushPotentia from a parent component
    // - we'd probably prefer this to be done by being able to expose the provenance of a value as a reactive quantity
    // A self-templating component that uses markup supplied by its parent
    fluid.def("fluid.selfTemplateViewComponent", {
        $layers: "fluid.viewComponent",
        templateTree: "{self}.parentTemplate",
        elideParent: false,
        $variety: "framework"
    });

    // A view rendering the template held as its member `template` - either markup, or a reference `{sfcLayer}` to the
    // template of a Single File Component, as written by fluid.sfcAugmentDef
    fluid.def("fluid.templateViewComponent", {
        $layers: "fluid.viewComponent",
        templateTree: "$compute:fluid.templateToTree({self}.template, {self}.verbatim)",
        $variety: "framework"
    });

    // An anonymous component rendering the markup of an element bearing @if or @else in another component's template,
    // which exists only whilst its condition holds - see fluid.activateTemplate. References within its markup, and
    // subcomponents designated within it by @id, are resolved against the component whose template it is part of.
    fluid.def("fluid.templateBlock", {
        $layers: "fluid.component",
        view: {
            $component: {
                $layers: "fluid.templateBlockView"
            }
        },
        $variety: "framework"
    });

    fluid.def("fluid.templateBlockView", {
        $layers: "fluid.viewComponent",
        elideParent: false,
        templateTree: "$compute:fluid.blockTemplateTree({self}.parentTemplate)",
        vTree: "$compute:fluid.activateBlockTemplate({self}.templateTree, {$parent}, {self})",
        $variety: "framework"
    });

    /**
     * Activate the template of a `fluid.templateBlock`, resolving its references against the component whose template
     * it is part of
     * @param {VNode} vtemplate - The block's template
     * @param {ComponentComputer} block - The block
     * @param {ComponentComputer} view - The block's view
     * @return {VNode} The activated tree
     */
    fluid.activateBlockTemplate = function (vtemplate, block, view) {
        return fluid.activateTemplate(vtemplate, block, view, fluid.templateScopeOf(block));
    };

    /**
     * Produce the template of a `fluid.templateBlock` - the markup of the element bearing @if or @else, which is marked
     * as a placeholder so that it does not acquire a default id
     * @param {VNode} parentTemplate - The markup of the element
     * @return {VNode} The block's template
     */
    fluid.blockTemplateTree = function (parentTemplate) {
        return {...parentTemplate, isPlaceholder: true};
    };

    /**
     * Parse markup supplied as a view's template, recording any problems with it which would otherwise pass silently -
     * tags left unclosed or closed without being opened, which the parser repairs as best it can, and top-level nodes
     * beyond the first, which are not rendered since the root of a template is elided onto its container. These are
     * held as the member `warnings` of the parsed tree, as reported by diagnostic tools.
     * @param {String} markup - The template's markup
     * @return {VNode} The parsed template, a fragment, bearing `warnings` if any problems were found
     */
    fluid.parseTemplateMarkup = function (markup) {
        const warnings = [];
        const warn = (message, range) => warnings.push(range?.start === undefined ? message :
            `${message} - at character ${range.start}: ${JSON.stringify(markup.substring(range.start, range.start + 60))}`);
        const tree = fluid.parseHTMLToTree(markup, {fragment: true, skipWhitespace: true, warn});
        const roots = tree.children.filter(child => !child.isComment);
        if (roots.length > 1) {
            warnings.push(`The template has ${roots.length} top-level nodes, but only the first is rendered - wrap them `
                + "in a single element");
        }
        if (warnings.length > 0) {
            tree.warnings = warnings;
        }
        return tree;
    };

    /**
     * Mark every node of a parsed tree as verbatim, so that it is not scanned for bindings by `fluid.activateTemplate`
     * @param {VNode} vnode - The root of the tree
     * @return {VNode} The same tree
     */
    fluid.markVerbatim = function (vnode) {
        vnode.verbatim = true;
        if (vnode.children) {
            vnode.children.forEach(fluid.markVerbatim);
        }
        return vnode;
    };

    /**
     * Parse markup to be rendered verbatim, e.g. HTML produced by a content pipeline. All of its top-level nodes are
     * held by a single root, which is elided onto the view's container, so that they are rendered within it. Whitespace
     * is kept, and no node is scanned for bindings - see `fluid.activateTemplate`.
     * @param {String} markup - The markup to be rendered
     * @return {VNode} The parsed tree, a fragment
     */
    fluid.parseVerbatimMarkup = function (markup) {
        const parsed = fluid.parseHTMLToTree(markup, {fragment: true, skipWhitespace: false});
        const root = fluid.markVerbatim({tag: "verbatim", attrs: {}, children: parsed.children});
        return {tag: "fragment", children: [root]};
    };

    /**
     * Resolve the template held by a view to its parsed tree
     * @param {String|Object} template - The view's template - either markup, or a reference `{sfcLayer}` to the template
     * of the named Single File Component layer, held in the template store
     * @param {Boolean} [verbatim] - If `true`, markup is parsed by `fluid.parseVerbatimMarkup` rather than as a template
     * @return {VNode|Unavailable} The parsed template, or an unavailable value if the template is neither of these
     */
    fluid.templateToTree = function (template, verbatim) {
        let togo;
        if (typeof(template) === "string" && verbatim) {
            togo = fluid.parseVerbatimMarkup(template);
        } else if (typeof(template) === "string") {
            togo = fluid.parseTemplateMarkup(template);
        } else if (fluid.isPlainObject(template, true) && typeof(template.sfcLayer) === "string") {
            togo = fluid.fetchParsedTemplate(template.sfcLayer);
        } else {
            const described = template === undefined ? "undefined" : JSON.stringify(template)?.substring(0, 100) ?? String(template);
            togo = fluid.unavailable({
                message: "The template of a view must be markup held as a String, or a reference {sfcLayer} to the "
                    + `template of a Single File Component, but it was ${described} - if it is computed, check that the `
                    + "function computing it returns its markup",
                variety: "error"
            });
        }
        return togo;
    };

    // Tag layer applied by fluid.sfcAugmentDef to every layer which was loaded from a Single File Component, allowing
    // its MIME type to be determined by fluid.layerMimeType
    fluid.def("fluid.sfcLayer", {
        $variety: "framework"
    });

    // Tag layer applied by fluid.sfcAugmentDef to the view of a layer loaded from a Single File Component with a template
    fluid.def("fluid.sfcTemplateViewComponent", {
        $layers: "fluid.templateViewComponent",
        $variety: "framework"
    });

    // A view which composites the partial templates of its parent's layers onto the template supplied by another of
    // its layers, at the relative containers they configure
    fluid.def("fluid.partialViewComponent", {
        $layers: "fluid.viewComponent",
        relativeContainer: fluid.unavailable({cause: "Relative container not configured", variety: "config"}),
        $variety: "framework"
    });

    fluid.renderSourceUrl = sourceUrl => ` written in <a class="fl-source-link" href="{sourceUrl}">${sourceUrl.split("/").pop()}</a>`;

    fluid.renderFullSite = site => {
        const path = site ? ` at <a href="#" class="fl-path-link">${fluid.renderSite(site)}</a>` : "";
        const layer = site && fluid.layerForSite(site);
        const layerText = layer ? ` in layer ${layer}` : "";
        const sourceUrl = layer && fluid.importMap[layer]?.url;
        const urlText = sourceUrl ? fluid.renderSourceUrl(sourceUrl) : "";
        return path + layerText + urlText;
    };

    fluid.renderOneCause = cause => {
        const siteText = Array.isArray(cause.site) ? cause.site.map(fluid.renderFullSite).join("<br/>") :
            fluid.renderFullSite(cause.site);
        return `<li>${cause.message}${siteText}</li>`;
    };

    fluid.renderError = function (container, unavailable) {
        // An unavailable value with a single cause holds it directly
        const errors = (unavailable.causes || [unavailable]).map(fluid.renderOneCause).join("\n");
        const markup = `<ul class="fl-error">${errors}</ul>`;
        // OK to flash this in since it will be replaced when proper rendering happens and has no browser state
        container.innerHTML = markup;
        // The report is the rendering's own, and so is reconciled away by the next one - see fluid.assignChildNodes
        container.childNodes.forEach(node => node.flOwned = true);
    };

    /**
     * @typedef {Object} RenderErrorReport
     * @property {Shadow} shadow - The shadow of the component which failed to render
     * @property {Element} container - The element where the failed material would have been rendered
     * @property {Unavailable} unavailable - Why it failed
     */

    /**
     * Render an error report in place, as the default policy of an error boundary
     * @param {RenderErrorReport} report - The report of the error
     */
    fluid.renderErrorReport = function (report) {
        fluid.renderError(report.container, report.unavailable);
    };

    // A component which takes responsibility for the presentation of errors in rendering the components within its
    // scope, e.g. a host which reports them alongside the widgets it hosts. Its policy is its `reportError` method,
    // which accepts a {RenderErrorReport} - by default the error is rendered in place, as it is where there is no
    // boundary. It is found by ordinary context resolution as {errorBoundary}, and so is not a "framework" layer, whose
    // names are not entered into scope.
    fluid.def("fluid.errorBoundary", {
        $layers: "fluid.component",
        reportError: "$method:fluid.renderErrorReport({0})",
        $variety: "frameworkAux"
    });

    /**
     * Find the error boundary responsible for the errors of a component - the component resolved as {errorBoundary}
     * from its parent, if it is available. Resolution starts from the parent since a boundary which has failed cannot be
     * responsible for its own errors.
     * @param {Shadow} shadow - The shadow of the component
     * @return {fluid.component|null} The error boundary, or `null` if there is none or it is not available
     */
    fluid.findErrorBoundary = function (shadow) {
        // As for fluid.resolveContext, but yielding the boundary's shadow rather than the signal of its instance
        const boundaryShadow = shadow.parentShadow?.ownScope.errorBoundary?.value;
        return boundaryShadow && !fluid.isUnavailable(boundaryShadow.availableInstance.get()) ?
            fluid.proxyMat(boundaryShadow.computer, boundaryShadow, []) : null;
    };

    /**
     * Report an error in rendering a component to its error boundary, or render it in place if it has none
     * @param {RenderErrorReport} report - The report of the error
     */
    fluid.reportRenderError = function (report) {
        // Finding the boundary reads the availability of ancestors, which must not become dependencies of the caller
        const boundary = fluid.cell.untracked(() => fluid.findErrorBoundary(report.shadow));
        if (boundary) {
            boundary.reportError(report);
        } else {
            fluid.renderErrorReport(report);
        }
    };

    /**
     * Find the container supplied to the view of a component through its potentia, e.g. by a host constructing it,
     * which can be found even when the component has failed to merge
     * @param {Shadow} shadow - The shadow of the component
     * @return {Element|null} The container, or `null` if none was supplied
     */
    fluid.potentiaContainer = function (shadow) {
        const mergeRecords = shadow.potentia._value.mergeRecords;
        return mergeRecords.reduce((acc, record) => record.layer?.view?.$component?.targetContainer || record.layer?.container || acc, null);
    };

    fluid.possiblyRenderError = function (shadow) {
        const that = shadow.that;
        const unavailableLayers = Object.values(shadow.unavailableLayerMap._value);
        if (unavailableLayers.length > 0) {
            // A component whose layers failed has no view of its own to render into, but may have been supplied a
            // container for one - e.g. one hosting a widget whose layer was rejected
            const container = fluid.potentiaContainer(shadow);
            const unavailable = fluid.mergeUnavailables(unavailableLayers);
            if (container && fluid.isErrorUnavailable(unavailable)) {
                fluid.reportRenderError({shadow, container, unavailable});
            }
        } else if (that?.$layers.includes("fluid.viewComponent")) {
            const vTree = fluid.deSignal(that.vTree);
            if (fluid.isErrorUnavailable(vTree)) {
                // Reported into the element it was to render into, since a view which fails to render has no container
                fluid.reportRenderError({shadow, container: fluid.deSignal(that.targetContainer), unavailable: vTree});
            }
        }
    };

    // The view of a fluid.componentList, which renders the views of the list's members in sequence. This is supplied
    // by fluid.activateTemplate in place of fluid.viewComponent when a template designates a component list
    fluid.def("fluid.listViewComponent", {
        $layers: "fluid.viewComponent",
        elideParent: false,
        // Note that this is activateTemplate in a regular view
        vTree: "$compute:fluid.listViewTree({$parent}, {$parent}.list)",
        $variety: "framework"
    });

    // Marks a layer as suitable to be instantiated as a top-level widget, e.g. by a host such as a canvas offering a
    // menu of widgets - nothing in a layer's own definition otherwise betrays this. Holds placeholders for material a
    // widget may optionally advertise to its host, and receives from its view whatever the host reports of it.
    fluid.def("fluid.topLevelWidget", {
        $layers: "fluid.component",
        // The size, as {w, h}, at which the widget would like to be hosted - null if it has no preference
        preferredSize: null,
        // The bounds, as {x, y, w, h}, at which the widget is currently hosted, as reported by its view - or, for a
        // widget nested within another of which its host reports nothing, e.g. one held as a subcomponent of an
        // umbrella widget which renders it into its own template, those of the nearest enclosing top-level widget
        hostBounds: "$compute:fluid.chooseHostBounds({self}.view.hostBounds, {self}.enclosingHostBounds)",
        enclosingHostBounds: {
            $bindable: {
                bind: "fluid.bindEnclosingHostBounds({self})"
            }
        },
        view: {
            $component: {
                $layers: "fluid.topLevelWidgetView"
            }
        },
        $variety: "framework"
    });

    /**
     * Choose the bounds at which a top-level widget is hosted
     * @param {ShapeBounds|null} own - The bounds reported for the widget by its view, or `null` if none are reported
     * @param {ShapeBounds|null} enclosing - The bounds of the nearest enclosing top-level widget, or `null` if there is none
     * @return {ShapeBounds|null} The bounds at which the widget is hosted
     */
    fluid.chooseHostBounds = (own, enclosing) => own || enclosing;

    /**
     * Find the bounds at which the nearest top-level widget enclosing a top-level widget is hosted
     * @param {fluid.component} self - The top-level widget
     * @return {Signal<ShapeBounds|null>|null} A signal for the bounds of the nearest enclosing top-level widget, or
     * `null` if there is none
     */
    fluid.bindEnclosingHostBounds = function (self) {
        let shadow = self[fluid.proxySymbol].shadow.parentShadow;
        while (shadow && !(shadow.that && fluid.hasLayer(shadow.that, "fluid.topLevelWidget"))) {
            shadow = shadow.parentShadow;
        }
        return shadow ? fluid.getForComponent(shadow, "hostBounds") : null;
    };

    // Applied to the view of every top-level widget, this is the attachment point for any machinery supplied by a host,
    // typically broadcast onto it by a $linkage with this layer as its input
    fluid.def("fluid.topLevelWidgetView", {
        // The bounds of the widget as hosted - null if its host does not report any, as it should not for a widget
        // which it does not itself host, e.g. one nested within another
        hostBounds: null,
        $variety: "framework"
    });

    /**
     * Determine whether a tag is that of the synthetic root of a parsed template - the fragment holding the top-level
     * nodes of a template, or the <template> block of an SFC - which is not itself rendered as an element
     * @param {String} tag - The tag
     * @return {Boolean} `true` if it is the tag of a template's root
     */
    // The tags of the roots of templates which are not themselves rendered - including the root holding the top-level
    // nodes of verbatim markup, so that a member of a list rendering verbatim markup splices its nodes into the list
    fluid.isTemplateRootTag = tag => tag === "fragment" || tag === "template" || tag === "verbatim" || tag === fluid.fragmentSlotTag;

    /**
     * Compute the vTree for a list of view components by concatenating the vTrees rendered by their views
     * @param {ComponentComputer} self - The component list
     * @param {Signal<ComponentComputer[]>} list - The list of view components
     * @return {Signal<VNode>} A signal for a VNode holding the list members' vTrees as its children
     */
    fluid.listViewTree = function (self, list) {
        return fluid.cell(undefined, {name: "fluid.listViewTree"}).computed(componentList => {
            const unwrappedList = componentList.map(e => fluid.deSignal(e[fluid.unavailableSymbol]));
            const unavailable = fluid.mergeUnavailables(unwrappedList);

            if (unavailable) {
                return unavailable;
            } else {
                const {
                    designalArgs: childTrees,
                    unavailable: treesUnavailable
                } = fluid.processSignalArgs(componentList.map(component => component.view.vTree));
                // A member whose view does not elide its template's root renders the root's children - e.g. several
                // top-level nodes of a template, or the contents of an SFC's <template> - which are spliced in its place.
                // Each is keyed by its member, so that its node follows the member however the list changes - the list's
                // path qualifies the key, since a list in a <fluid-fragment> slot is spliced amongst other children
                const listPath = self[$m].path;
                const keyed = (childTree, component) => {
                    const memberKey = `${listPath}[${component[$m].memberName}]`;
                    const vnodes = fluid.isTemplateRootTag(childTree.tag) ? childTree.children : [childTree];
                    return vnodes.map((vnode, i) => typeof(vnode) === "string" ? vnode : Object.assign(vnode, {listKey: `${memberKey}#${i}`}));
                };
                return treesUnavailable || {
                    tag: "template",
                    children: childTrees.flatMap((childTree, i) => keyed(childTree, componentList[i])),
                    _id: vnode_id++
                };
            }
        }, [list], {mapArg: fluid.deproxyAndDesignal});
    };

    /**
     * Fetch a module map named by the `modules` attribute of a `<fluid-module>` - see `fluid.module.registerMap`. A map
     * which cannot be fetched is taken to be empty, with a warning, e.g. when copyOut.js boots a page before writing
     * its map for the first time, and locates its modules for itself.
     * @param {String} mapUrl - The absolute URL of the map
     * @return {Cell<Object<String, String>>} A cell holding the map, pending whilst it is fetched
     */
    fluid.fetchModuleMap = function (mapUrl) {
        const load = async function () {
            let togo = {};
            try {
                const response = await fetch(mapUrl);
                if (response.ok) {
                    togo = await response.json();
                } else {
                    fluid.log(fluid.logLevel.WARN, "Module map " + mapUrl + " could not be fetched - status " + response.status);
                }
            } catch (err) {
                fluid.log(fluid.logLevel.WARN, "Module map " + mapUrl + " could not be fetched - " + err);
            }
            return togo;
        };
        return fluid.cell(fluid.unavailable({message: `Pending I/O for module map ${mapUrl}`, variety: "pending"}),
            {name: `fluid.fetchModuleMap for URL ${mapUrl}`}).computed(load, []);
    };

    /**
     * Creates an effect that automatically instantiates self-booting Fluid components for elements
     * in the document that have the `fluid-layers` attribute.
     *
     * This function performs a live query for all elements with the `fluid-layers` attribute.
     * For each such element, if it is not already registered in the `viewContainerRegistry`,
     * it splits the attribute value into layer names, instantiates a new component with those layers,
     * and registers the component's shadow in the registry.
     *
     * @param {Document} dokkument - The document in which to search for self-booting components.
     * @return {Effect} An effect that manages the instantiation and registration of self-booting components.
     */
    fluid.makeSelfBootEffect = function (dokkument) {
        // Many thanks to Hugo Daniel https://hugodaniel.com/pages/boredom/ for inspiration for this concept
        const selfBootQuery = fluid.liveQuerySelectorAll("*[fluid-layers]", dokkument, dokkument);
        return fluid.cell.effect( () => {
            const elements = selfBootQuery.get();
            // A page whose own component tree renders it boots none of its elements alone - see fluid.pageBootAttribute
            const pageBoots = dokkument.documentElement?.hasAttribute(fluid.pageBootAttribute);
            (pageBoots ? [] : elements).forEach(element => {
                const existing = fluid.viewContainerRegistry.get(element);
                if (!existing && !fluid.islandElements.has(element)) {
                    const layers = element.getAttribute("fluid-layers").split(" ").map(layer => layer.trim());
                    const [firstLayer, ...restLayers] = layers;
                    const potentia = fluid.attrsToPotentia(fluid.elementAttrs(element));
                    const instance = fluid.initFreeComponent(firstLayer, {
                        interiorText: fluid.elementInteriorText(element),
                        ...potentia,
                        $layers: restLayers,
                        view: {
                            ...potentia.view,
                            $component: {
                                ...potentia.view?.$component,
                                targetContainer: element
                            }
                        }
                    });
                    // Put this in early in case instantiation fails - TODO standardise access to shadow
                    fluid.viewContainerRegistry.set(element, instance[$t].shadow);
                    const live = fluid.attrsToLive(fluid.elementAttrs(element));
                    if (live) {
                        fluid.writeElementLive(instance, live);
                    }
                }
            });
        }, null, {name: `fluid.selfBootEffect for document at ${dokkument.location}`});
    };

    /**
     * Report any layers which are demanded but undefined, with fluid.reportUndefinedLayers, each time the graph of cells
     * falls idle - allocated once, by the first document to boot
     */
    fluid.reportUndefinedLayersOnIdle = function () {
        fluid.undefinedLayersEffect ||= fluid.cell.effect(idle => {
            if (idle) {
                fluid.reportUndefinedLayers();
            }
        }, [fluid.cell.idleSignal], {name: "Report of undefined layers"});
    };

    /**
     * Boots the Infusion framework for a given document by acquiring modules and import maps,
     * and initializing self-booting components.
     *
     * This function performs the following steps:
     * - On document load, it acquires all `<fluid-module>` elements and registers them, together with the modules
     *   located by any of their module maps, which are first fetched.
     * - It processes all `<fluid-import>` elements to build the import map and initiate SFC loading, and loads the SFCs
     *   held inline in `<fluid-sfc>` elements - see `fluid.acquireInlineSFCs`.
     * - It returns an effect that tracks and instantiates self-booting components found in the document.
     *
     * @param {Document} dokkument - The document to boot the Fluid framework within.
     * @return {Effect} An effect that manages self-booting component instantiation.
     */
    fluid.bootDocument = function (dokkument) {
        fluid.applyOnLoad(() => {
            fluid.acquireInlineSFCs(dokkument);
            const modules = fluid.acquireModules(dokkument, dokkument.documentElement);
            const mapUrls = Object.values(modules).map(rec => rec.mapUrl).filter(mapUrl => mapUrl);
            if (mapUrls.length === 0) {
                fluid.docToImportMap(dokkument, dokkument.documentElement);
            } else {
                // The document's imports may refer to modules located by the maps, which are first loaded
                let acquired = false;
                fluid.cell.effect((...maps) => {
                    if (!acquired) {
                        acquired = true;
                        maps.forEach((map, i) => fluid.module.registerMap(mapUrls[i], map));
                        fluid.docToImportMap(dokkument, dokkument.documentElement);
                    }
                }, mapUrls.map(fluid.fetchModuleMap), {name: `Module maps for document at ${dokkument.location}`});
            }
        });
        const effect = fluid.makeSelfBootEffect(dokkument);
        fluid.cell.stabilize();
        // Whenever loading has settled, any layer still demanded but undefined is reported, since whatever needs it will
        // otherwise wait silently forever - an SFC loaded on demand may demand further layers after the first settling
        fluid.reportUndefinedLayersOnIdle();
        return effect;
    };

};

if (typeof(fluid) !== "undefined") {
    fluidViewScope(fluid);
}
