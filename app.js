const path = require('path');
const core = require('template-core');
let app = new core.app(path.resolve('./config/index'));
app.start();