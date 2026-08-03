/**
 * =====================================================================
 * نظام تسجيل الحضور — Google Apps Script (الخادم)
 * =====================================================================
 * يستقبل بيانات الحضور من الواجهة الأمامية عبر POST بصيغة JSON،
 * يتحقق منها، ثم يضيفها كصف جديد في Google Sheet.
 *
 * الأعمدة (بالترتيب):
 * Employee Name | Date | Time | Timestamp | Latitude | Longitude |
 * Accuracy | Google Maps Link | IP Address | Browser | Operating System
 * =====================================================================
 */

// اسم الورقة (Sheet) المستخدمة لتخزين البيانات
const SHEET_NAME = 'Attendance';

// ترتيب وأسماء الأعمدة الثابتة
const HEADERS = [
  'Employee Name',
  'Employee Code',
  'Date',
  'Time',
  'Timestamp',
  'Latitude',
  'Longitude',
  'Accuracy',
  'Google Maps Link',
  'IP Address',
  'Browser',
  'Operating System'
];

/**
 * نقطة الدخول الرئيسية لطلبات POST القادمة من الواجهة.
 */
function doPost(e) {
  try {
    const payload = parseRequestBody_(e);
    const validated = validatePayload_(payload);
    appendAttendanceRow_(validated);

    return jsonResponse_({ success: true });
  } catch (err) {
    return jsonResponse_({ success: false, message: err.message || 'حدث خطأ غير متوقع.' });
  }
}

/**
 * يسمح باختبار سريع للرابط عبر GET (لا يقوم بأي كتابة).
 */
function doGet(e) {
  return jsonResponse_({
    success: true,
    message: 'خدمة تسجيل الحضور تعمل بنجاح. استخدم POST لإرسال البيانات.'
  });
}

/* ----------------------------------------------------------------- *
 * دوال مساعدة
 * ----------------------------------------------------------------- */

/**
 * يحلل جسم الطلب القادم كنص JSON إلى كائن.
 */
function parseRequestBody_(e) {
  if (!e || !e.postData || !e.postData.contents) {
    throw new Error('لا توجد بيانات في الطلب.');
  }
  try {
    return JSON.parse(e.postData.contents);
  } catch (err) {
    throw new Error('صيغة البيانات المرسلة غير صحيحة (JSON).');
  }
}

/**
 * يتحقق من صحة الحقول المطلوبة وينظّف اسم الموظف من أي محتوى خطر.
 */
function validatePayload_(data) {
  if (!data || typeof data !== 'object') {
    throw new Error('بيانات الطلب غير صالحة.');
  }

  const name = sanitizeText_(data.employeeName);
  if (!name) {
    throw new Error('اسم الموظف مطلوب ولا يمكن أن يكون فارغًا.');
  }
  if (name.length > 80) {
    throw new Error('اسم الموظف طويل جدًا.');
  }

  const employeeCode = sanitizeText_(data.employeeCode);
  if (!employeeCode) {
    throw new Error('الكود الوظيفي مطلوب ولا يمكن أن يكون فارغًا.');
  }
  if (employeeCode.length > 30) {
    throw new Error('الكود الوظيفي طويل جدًا.');
  }

  const latitude = Number(data.latitude);
  const longitude = Number(data.longitude);
  const accuracy = Number(data.accuracy);

  if (isNaN(latitude) || latitude < -90 || latitude > 90) {
    throw new Error('قيمة خط العرض (Latitude) غير صالحة.');
  }
  if (isNaN(longitude) || longitude < -180 || longitude > 180) {
    throw new Error('قيمة خط الطول (Longitude) غير صالحة.');
  }
  if (isNaN(accuracy) || accuracy < 0) {
    throw new Error('قيمة دقة الموقع (Accuracy) غير صالحة.');
  }

  return {
    employeeName: name,
    employeeCode,
    date: sanitizeText_(data.date) || Utilities.formatDate(new Date(), 'GMT', 'yyyy-MM-dd'),
    time: sanitizeText_(data.time) || Utilities.formatDate(new Date(), 'GMT', 'HH:mm:ss'),
    timestamp: sanitizeText_(data.timestamp) || new Date().toISOString(),
    latitude,
    longitude,
    accuracy,
    mapsLink: sanitizeText_(data.mapsLink) || `https://maps.google.com/?q=${latitude},${longitude}`,
    ipAddress: sanitizeText_(data.ipAddress) || 'غير متاح',
    browser: sanitizeText_(data.browser) || 'غير معروف',
    os: sanitizeText_(data.os) || 'غير معروف'
  };
}

/**
 * يزيل وسوم HTML/سكريبت المحتملة من أي نص قادم من العميل.
 */
function sanitizeText_(value) {
  if (value === undefined || value === null) return '';
  return String(value)
    .replace(/<[^>]*>/g, '')
    .replace(/[<>]/g, '')
    .trim();
}

/**
 * يضيف صفًا جديدًا إلى ورقة الحضور، وينشئ الورقة/الأعمدة تلقائيًا إن لزم.
 */
function appendAttendanceRow_(row) {
  const sheet = getOrCreateSheet_();

  sheet.appendRow([
    row.employeeName,
    row.employeeCode,
    row.date,
    row.time,
    row.timestamp,
    row.latitude,
    row.longitude,
    row.accuracy,
    row.mapsLink,
    row.ipAddress,
    row.browser,
    row.os
  ]);
}

/**
 * يعيد ورقة "Attendance"، وينشئها مع صف العناوين إذا لم تكن موجودة،
 * أو يضيف صف العناوين إذا كانت الورقة موجودة لكن فارغة.
 */
function getOrCreateSheet_() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = spreadsheet.getSheetByName(SHEET_NAME);

  if (!sheet) {
    sheet = spreadsheet.insertSheet(SHEET_NAME);
  }

  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
    sheet.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }

  return sheet;
}

/**
 * يبني استجابة JSON موحّدة.
 */
function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
