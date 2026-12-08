'use strict';

// مدخل الاستضافة على Vercel، ويستخدم نفس المعالج الخاص بالخادم المحلي.
const { createHandler } = require('../lib/core');
module.exports = createHandler();
