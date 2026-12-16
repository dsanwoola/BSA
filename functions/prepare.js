"use strict";
const path = require("node:path");
require("node:fs").copyFileSync(path.join(__dirname, "../js/complaint-kit.js"), path.join(__dirname, "complaint-kit.js"));
