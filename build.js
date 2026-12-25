/* eslint-env node */
"use strict";

const glob = require("glob"),
    fs = require("fs-extra"),
    childProcess = require("child_process");

const fluid = require("infusion"),
    infusion6 = require("./src/locateInfusion6.js");
const terser = require("terser");
const path = require("path");

// Builds into docs, for GitHub Pages, the older visualisations driven by .lz4 files, as imerss-viz-all.js, the bundles
// of the "new" framework from which Xetthecum's story map is built, as imerss-viz-lib.js and imerss-viz-new-core.js,
// and the pages of the newer visualisations ported to Infusion 6 together with the modules they depend upon - see
// buildI6 below. Each of these is a step which may be run by itself, as by the build:* scripts of package.json - see the
// foot of this file

const buildIndex = {
    libSource: [
        "node_modules/infusion/src/framework/core/css/fluid.css",
        "node_modules/infusion/src/lib/jquery/ui/css/default-theme/core.css",
        "node_modules/infusion/src/lib/jquery/ui/css/default-theme/tooltip.css",
        "node_modules/infusion/src/lib/jquery/ui/css/default-theme/theme.css",
        "node_modules/jquery-ui/themes/base/tabs.css",
        "node_modules/accessible-autocomplete/dist/accessible-autocomplete.min.js",
        "node_modules/accessible-autocomplete/dist/accessible-autocomplete.min.css",
        //        "node_modules/infusion/src/lib/jquery/core/js/jquery.js",
        "src/client/css/imerss-core.css",
        "src/lib/signals-core.min.js",
        "node_modules/infusion/src/lib/jquery/ui/js/version.js",
        "node_modules/infusion/src/lib/jquery/ui/js/keycode.js",
        "node_modules/jquery-ui/ui/safe-active-element.js",
        "node_modules/jquery-ui/ui/widget.js",
        "node_modules/jquery-ui/ui/unique-id.js",
        "node_modules/jquery-ui/ui/position.js",
        "node_modules/jquery-ui/ui/widgets/tooltip.js",
        "node_modules/infusion/src/framework/core/js/jquery.keyboard-a11y.js",
        "node_modules/infusion/src/framework/core/js/Fluid.js",
        "node_modules/infusion/src/framework/core/js/FluidPromises.js",
        "node_modules/infusion/src/framework/core/js/FluidDebugging.js",
        "node_modules/infusion/src/framework/core/js/FluidDocument.js",
        "node_modules/infusion/src/framework/core/js/FluidIoC.js",
        "node_modules/infusion/src/framework/core/js/DataBinding.js",
        "node_modules/infusion/src/framework/core/js/ModelTransformation.js",
        "node_modules/infusion/src/framework/core/js/ModelTransformationTransforms.js",
        "node_modules/infusion/src/framework/enhancement/js/ContextAwareness.js",
        "node_modules/infusion/src/framework/enhancement/js/ProgressiveEnhancement.js",
        "node_modules/infusion/src/framework/core/js/FluidView.js",
        "node_modules/infusion/src/framework/core/js/FluidView-browser.js",
        "node_modules/infusion/src/framework/core/js/NewViewSupport.js",
        "node_modules/infusion/src/framework/core/js/DataSource.js",
        "node_modules/infusion/src/framework/core/js/ResourceLoader.js",
        "node_modules/infusion/src/framework/core/js/ResourceLoader-browser.js",
        "src/client/js/new/fluidNew.js",
        "src/client/js/colour.js"
    ],
    oldSource: [
        "src/client/css/imerss-viz.css",
        "src/auxBuild/restoreJQuery.js",
        "src/lib/jquery-ui-widgets-tabs.js",
        "src/lib/lz4.js",
        "src/client/js/imerss-viz.js",
        "src/client/js/autocomplete.js",
        "src/client/js/leafletMap.js",
        "src/client/js/datasetControls.js",
        "src/client/js/leafletMapWithGrid.js",
        "src/client/js/leafletMapWithBareRegions.js",
        "src/client/js/leafletMapWithRegions.js",
        "src/client/js/renderSVG.js",
        "src/client/js/tabs.js",
        "src/client/js/checklist.js",
        "src/client/js/xetthecum.js"
    ],
    // Source for simplified environments such as Xetthecum without features like tabs, polygon drawing, etc.
    newCoreSource: [
        "src/utils/utils.js",
        "node_modules/papaparse/papaparse.min.js",
        "src/client/css/maplibre-gl.css",
        "node_modules/maplibre-gl/dist/maplibre-gl-dev.js",
        "src/client/js/new/taxonDisplay.js",
        "src/client/js/new/imerss-new.js",
        "src/client/js/new/newChecklist.js"
    ],
    codeHeader: "",
    codeFooter: "", // "\njQuery.noConflict()",
    copy: [{
        src: "node_modules/infusion/src/lib/jquery/core/js/jquery.js",
        dest: "docs/js/jquery.js"
    }, {
        src: "src/client/img",
        dest: "docs/img"
    }, {
        src: "src/client/json",
        dest: "docs/json"
    }, {
        src: "src/client/html",
        dest: "docs/html"
    }, {
        src: "src/client/css/*.css",
        dest: "docs/css"
    }, {
        src: "src/client/fonts",
        dest: "docs/fonts"
    }, {
        src: "src/buildSource/*.html",
        dest: "docs/"
    }, {
        src: "data/dataPaper-I/Life.json.lz4",
        dest: "docs/data/dataPaper-I/Life.json.lz4"
    }, {
        src: "data/Valdes/Life.json.lz4",
        dest: "docs/data/Valdes/Life.json.lz4"
    }, {
        src: "data/Galiano/Galiano-Life.json.lz4",
        dest: "docs/data/Galiano/Galiano-Life.json.lz4"
    }, {
        src: "data/Comprehensive Lists/Comp-Life.json.lz4",
        dest: "docs/data/Comprehensive Lists/Comp-Life.json.lz4"
    }, {
        src: "data/Galiano/Galiano_map_0.js",
        dest: "docs/data/Galiano/Galiano_map_0.js"
    }, {
        src: "data/Galiano WoL/Life.json.lz4",
        dest: "docs/data/Galiano WoL/Life.json.lz4"
    }, {
        src: "data/Xetthecum/Life.json.lz4",
        dest: "docs/data/Xetthecum/Life.json.lz4"
    }, {
        src: "data/Squamish/Squamish-Life.json.lz4",
        dest: "docs/data/Squamish/Squamish-Life.json.lz4"
    }, {
        src: "data/Pepiowelh/Life.json.lz4",
        dest: "docs/data/Pepiowelh/Life.json.lz4"
    }, {
        src: "src/lib/brightsign-keyboard.js",
        dest: "docs/js/brightsign-keyboard.js"
    }, {
        src: "data/b-team/plant-pollinators-Atlas.viz",
        dest: "docs/data/b-team/plant-pollinators-Atlas.viz"
    }, {
        src: "data/Galiano 2023 BioBlitz/Galiano_Island_vascular_plant_records_consolidated-prepared.viz",
        dest: "docs/data/Galiano 2023 BioBlitz/Galiano_Island_vascular_plant_records_consolidated-prepared.viz"
    }, {
        src: "data/dataPaper-II/Salish_Sea_marine_diatom_records_consolidated_aligned_2025-03.viz",
        dest: "docs/data/dataPaper-II/Salish_Sea_marine_diatom_records_consolidated_aligned_2025-03.viz"
    }, {
        src: "data/dataPaper-II/Salish_Sea_marine_diatom_records_consolidated_aligned_2025-03-details.viz",
        dest: "docs/data/dataPaper-II/Salish_Sea_marine_diatom_records_consolidated_aligned_2025-03-details.viz"
    }
    ],
    // The pages of the visualisations ported to Infusion 6, copied into docs from src/buildSource with the rest of its
    // pages - see buildI6. The plant-pollinator atlas is verified as built, by the test of its round trip between its
    // minimal and hydrated forms - the others are written by the same steps, from the same modules
    i6Pages: ["indexBeasAtlas.html", "indexBlitz.html", "indexDiatoms.html"],
    i6Verify: {
        page: "indexBeasAtlas.html",
        test: "test/i6/bbeaHydrationRoundTrip.js"
    }
};

// These two taken from reknit.js

const copyGlob = function (sourcePattern, targetDir, exclude = []) {
    console.log("copyGlob ", sourcePattern);
    const fileNames = glob.sync(sourcePattern).filter(filePath => !exclude.includes(path.basename(filePath)));
    console.log("Got files ", fileNames);
    fileNames.forEach(filePath => {
        const fileName = path.basename(filePath);
        const destinationPath = path.join(targetDir, fileName);

        fs.ensureDirSync(path.dirname(destinationPath));
        fs.copyFileSync(filePath, destinationPath);
        console.log(`Copied file: ${fileName}`);
    });
};

/** Copy dependencies into docs directory for GitHub pages **/

/**
 * Copy a file, a directory, or the files matching a glob
 * @param {String} source - The source path, which may refer to a module, or be a glob
 * @param {String} target - The target path - a directory if the source is a glob
 * @param {String[]} [exclude] - The names of files matching a glob which are not to be copied
 */
const copyDep = function (source, target, exclude) {
    const targetPath = fluid.module.resolvePath(target);
    const sourceModule = fluid.module.refToModuleName(source);
    if (sourceModule && sourceModule !== "maxwell") {
        require(sourceModule);
    }
    const sourcePath = fluid.module.resolvePath(source);
    if (sourcePath.includes("*")) {
        copyGlob(sourcePath, targetPath, exclude);
    } else {
        fs.ensureDirSync(path.dirname(targetPath));
        fs.copySync(sourcePath, targetPath);
        console.log(`Copied file: ${targetPath}`);
    }
};


const filesToContentHash = function (allFiles, extension) {
    const extFiles = allFiles.filter(function (file) {
        return file.endsWith(extension);
    });
    // console.log("Computed content hash ", extFiles, " for extension ", extension);
    const hash = Object.fromEntries(
        extFiles.map(filename => [filename, fs.readFileSync(filename, "utf8")])
    );
    return hash;
};

const minify = async function (hash, filename) {
    fluid.log("Minifying " + Object.keys(hash).length + " JS files to " + filename);
    return await terser.minify(hash, {
        mangle: false,
        compress: false, // https://github.com/terser/terser?tab=readme-ov-file#terser-fast-minify-mode
        sourceMap: {
            filename,
            url: filename + ".map",
            root: "../.."
        }
    });
};

/**
 * Build the bundles of the "new" framework from which Xetthecum's story map is built - see the config.json5 of
 * https://github.com/IMERSS/xetthecum-storymap-story, which copies them from docs
 * @param {Object} buildIndex - The build index
 * @return {Promise} A promise which resolves once the bundles are written
 */
const buildStory = async function (buildIndex) {
    fs.ensureDirSync("docs/js");
    fs.ensureDirSync("docs/css");

    // imerss-viz-lib.js contains just upstream libraries we depend on, to support reasonably easy deploy of "new" framework
    const libJsHash = filesToContentHash(buildIndex.libSource, ".js");
    console.log("libFiles ", buildIndex.libSource);
    const minifiedLib = await minify(libJsHash, "imerss-viz-lib.js");

    const newCoreJsHash = filesToContentHash(buildIndex.newCoreSource, ".js");
    console.log("newCoreFiles ", buildIndex.newCoreSource);
    const newCoreJs = await minify(newCoreJsHash, "imerss-viz-new-core.js");


    fs.writeFileSync("docs/js/imerss-viz-lib.js", minifiedLib.code, "utf8");
    fs.writeFileSync("docs/js/imerss-viz-lib.js.map", minifiedLib.map);
    fs.writeFileSync("docs/js/imerss-viz-new-core.js", newCoreJs.code, "utf8");
    fs.writeFileSync("docs/js/imerss-viz-new-core.js.map", newCoreJs.map);

    const cssLibHash = filesToContentHash(buildIndex.libSource, ".css");
    const cssLibConcat = String.prototype.concat.apply("", Object.values(cssLibHash));

    const cssNewCoreHash = filesToContentHash(buildIndex.newCoreSource, ".css");
    const cssNewCoreConcat = String.prototype.concat.apply("", Object.values(cssNewCoreHash));


    fs.writeFileSync("docs/css/imerss-viz-lib.css", cssLibConcat);
    fs.writeFileSync("docs/css/imerss-viz-new-core.css", cssNewCoreConcat);

};

/**
 * Build the bundle of the older visualisations driven by .lz4 files, imerss-viz-all
 * @param {Object} buildIndex - The build index
 * @return {Promise} A promise which resolves once the bundle is written
 */
const buildLegacy = async function (buildIndex) {
    const allOldFiles = buildIndex.libSource.concat(buildIndex.oldSource);
    console.log("allOldFiles ", allOldFiles);

    const oldJsHash = filesToContentHash(allOldFiles, ".js");
    const allOldJsHash = fluid.extend({header: buildIndex.codeHeader}, oldJsHash, {footer: buildIndex.codeFooter});
    const minifiedAllOld = await minify(allOldJsHash, "imerss-viz-all.js");

    fs.ensureDirSync("docs/js");
    fs.writeFileSync("docs/js/imerss-viz-all.js", minifiedAllOld.code, "utf8");
    fs.writeFileSync("docs/js/imerss-viz-all.js.map", minifiedAllOld.map);


    const allOldCssHash = filesToContentHash(allOldFiles, ".css");
    const allOldCssConcat = String.prototype.concat.apply("", Object.values(allOldCssHash));

    fs.ensureDirSync("docs/css");
    fs.writeFileSync("docs/css/imerss-viz-all.css", allOldCssConcat);
};

/**
 * Copy into docs the stylesheets, images, fonts, data and pages which are served as they are. The pages ported to
 * Infusion 6 are left to buildI6, so that those already hydrated are not overwritten by their minimal forms.
 * @param {Object} buildIndex - The build index
 */
const copyStatic = function (buildIndex) {
    buildIndex.copy.forEach(function (oneCopy) {
        copyDep(oneCopy.src, oneCopy.dest, buildIndex.i6Pages);
    });
    fluid.log("Copied " + buildIndex.copy.length + " sets of files to " + fs.realpathSync("docs"));
};

/**
 * Run a node script from this checkout in a child process, failing the build if it fails
 * @param {String[]} args - The script and its arguments
 */
const runNode = function (args) {
    console.log("Running node " + args.join(" "));
    const result = childProcess.spawnSync(process.execPath, args, {stdio: ["ignore", "pipe", "inherit"], encoding: "utf8",
        maxBuffer: 256 * 1024 * 1024});
    const reported = (result.stdout || "").split("\n").filter(line => !line.startsWith("fluid.loadInContext"));
    console.log(reported.slice(-12).join("\n"));
    if (result.status !== 0) {
        throw new Error("node " + args.join(" ") + " failed with status " + result.status);
    }
};

/**
 * Build into docs the pages of the visualisations ported to Infusion 6, copied there from src/buildSource,
 * where each is written as it is served from docs. Infusion 6's copyOut.js copies into docs/vendor the files of the
 * modules each page depends upon, from this checkout and from Infusion 6 - installed by npm, or as named by moduleOverrides.json5 - and writes docs/fluid-modules.json
 * locating them. Finally each page is hydrated in place from its real data, with Infusion in its built form, so that it
 * shows its rendering, and holds the results of its queries of startup, before it boots - the page as written in
 * src/buildSource is recovered from it by dehydrate.js. Being a runnable application, a page is refused if any of its
 * components is rendered from a placeholder - see FLUID-7032.
 * The other files a page refers to are copied by copyStatic, which must be run first.
 * @param {Object} buildIndex - The build index
 */
const buildI6 = function (buildIndex) {
    // Infusion 6 as installed by npm, or the checkout named for it by moduleOverrides.json5
    const infusion6Dir = infusion6.dir();
    buildIndex.i6Pages.forEach(page => copyDep("src/buildSource/" + page, "docs/" + page));
    const pages = buildIndex.i6Pages.map(page => path.join("docs", page));
    // The stylesheets of the Oregon State University site hosting the atlases refer to its theme's fonts and images,
    // which are served only there, and to forms of its fonts which are not held here
    const sources = ["--source", "infusion-6=" + infusion6Dir, "--source", "imerss-bioinfo=.",
        "--ignore-missing", "sites/all/", "--ignore-missing", "fonts/OSU/"];
    // Copied once in the form booted by FluidBoot.js, which the minimal pages verified are written in, and once in
    // the built form in which they are hydrated
    runNode([path.join(infusion6Dir, "src/framework/server/copyOut.js"), ...pages, ...sources, "--framework", "boot"]);
    runNode([path.join(infusion6Dir, "src/framework/server/copyOut.js"), ...pages, ...sources, "--framework", "built"]);
    pages.forEach(page => runNode([path.join(infusion6Dir, "src/framework/server/hydrate.js"), page, "-o", page, "--framework", "built",
        "--no-placeholders"]));
};

/**
 * Verify the plant-pollinator atlas as already built into docs by buildI6, by its test, which checks that it renders
 * identically in the browser whether booted from its minimal form or from its hydrated form, and that its hydration is
 * reversed exactly by dehydrate.js. The test is given a temporary copy of the page's minimal form, beside the built page,
 * which is left as it is.
 * @param {Object} buildIndex - The build index
 */
const verifyI6 = function (buildIndex) {
    const {page, test} = buildIndex.i6Verify;
    const verifyPage = page.replace(/\.html$/, "-verify.html");
    const verifyPath = path.join("docs", verifyPage);
    if (fs.existsSync("docs/fluid-modules.json")) {
        fs.copySync(path.join("src/buildSource", page), verifyPath);
        try {
            runNode([test, "docs", verifyPage]);
        } finally {
            fs.removeSync(verifyPath);
        }
    } else {
        throw new Error("Nothing to verify in docs - run the step i6 first");
    }
};

fluid.setLogging(true);

// Usage: node build.js [step ...] [--no-verify]
// Each step builds into an existing docs, leaving the output of the others alone. They are run in the order listed here:
//   legacy       Build the bundle of the older visualisations driven by .lz4 files
//   story        Build the bundles from which Xetthecum's story map is built
//   copy         Copy the stylesheets, images, fonts, data and pages which are served as they are
//   i6           Build the pages ported to Infusion 6
//   verify       Verify the plant-pollinator atlas as built by i6, in a headless browser
// With no step given, docs is removed and every step is run - other than verify, if --no-verify is given
const steps = {
    legacy: buildLegacy,
    story: buildStory,
    copy: copyStatic,
    i6: buildI6,
    verify: verifyI6
};

const build = async function (buildIndex, args) {
    const requested = args.filter(arg => arg !== "--no-verify");
    const unknown = requested.filter(arg => !Object.hasOwn(steps, arg));
    if (unknown.length > 0) {
        throw new Error("Unknown build step " + unknown.join(", ") + " - the steps are " + Object.keys(steps).join(", "));
    }
    const isFull = requested.length === 0;
    if (isFull) {
        fs.removeSync("docs");
    }
    const toRun = Object.keys(steps).filter(step => (isFull || requested.includes(step)) &&
        !(step === "verify" && args.includes("--no-verify")));
    for (const step of toRun) {
        console.log("Build step: " + step);
        await steps[step](buildIndex);
    }
};

build(buildIndex, process.argv.slice(2)).then(null, function (error) {
    console.log(error);
    process.exitCode = 1;
});
