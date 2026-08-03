/* =========================================================
   نظام تسجيل الحضور — منطق الواجهة
   ========================================================= */

// ⚠️ ضع هنا رابط Google Apps Script Web App بعد نشره (راجع README.md)
const WEB_APP_URL = 'https://script.google.com/macros/s/AKfycbxWJOYDgYCU8NafgL1m737ibDYWd7LSxgDAA0FR52zYyHkiP3T-FBRek-bzJXVnJRTXtA/exec';

// أقصى دقة موقع مقبولة بالمتر — أي قيمة أكبر تمنع الإرسال
const MAX_ACCEPTABLE_ACCURACY = 150;

// مدة تعطيل الزر بعد نجاح الإرسال (بالثواني)
const COOLDOWN_SECONDS = 5;

// ---------------------------------------------------------
// عناصر DOM
// ---------------------------------------------------------
const form              = document.getElementById('attendanceForm');
const nameInput         = document.getElementById('employeeName');
const nameError         = document.getElementById('nameError');
const codeInput         = document.getElementById('employeeCode');
const codeError         = document.getElementById('codeError');
const submitBtn         = document.getElementById('submitBtn');
const btnLabel          = document.getElementById('btnLabel');
const btnSpinner        = document.getElementById('btnSpinner');
const statusMessage     = document.getElementById('statusMessage');
const locationPanel     = document.getElementById('locationPanel');
const locationRadar     = document.getElementById('locationRadar');
const locAccuracy       = document.getElementById('locAccuracy');
const locCoords         = document.getElementById('locCoords');
const mapPreviewLink    = document.getElementById('mapPreviewLink');
const refreshLocationBtn = document.getElementById('refreshLocationBtn');
const lastSent          = document.getElementById('lastSent');
const lastSentTime      = document.getElementById('lastSentTime');
const themeToggle       = document.getElementById('themeToggle');
const liveClock         = document.getElementById('liveClock');
const liveDate          = document.getElementById('liveDate');

let currentPosition = null; // آخر موقع تم الحصول عليه بنجاح
let isSubmitting = false;

// ---------------------------------------------------------
// الساعة الحية
// ---------------------------------------------------------
function updateLiveClock() {
  const now = new Date();
  liveClock.textContent = now.toLocaleTimeString('ar-EG', { hour12: false });
  liveDate.textContent = now.toLocaleDateString('ar-EG', {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
  });
}
updateLiveClock();
setInterval(updateLiveClock, 1000);

// ---------------------------------------------------------
// الوضع الداكن
// ---------------------------------------------------------
function initTheme() {
  const saved = localStorage.getItem('attendance_theme');
  if (saved) document.documentElement.setAttribute('data-theme', saved);
}
initTheme();

themeToggle.addEventListener('click', () => {
  const current = document.documentElement.getAttribute('data-theme');
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const isDark = current ? current === 'dark' : prefersDark;
  const next = isDark ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('attendance_theme', next);
});

// ---------------------------------------------------------
// تعقيم وتحقق من الاسم (يمنع HTML/JS ويرفض القيم الفارغة)
// ---------------------------------------------------------
function sanitizeName(raw) {
  return raw
    .replace(/<[^>]*>/g, '')      // إزالة أي وسوم HTML
    .replace(/[<>]/g, '')         // إزالة أي أقواس متبقية
    .trim();
}

function validateName(raw) {
  const clean = sanitizeName(raw);
  if (!clean) return { valid: false, reason: 'الرجاء إدخال اسمك.' };
  if (clean.length < 2) return { valid: false, reason: 'الاسم قصير جدًا.' };
  if (clean.length > 80) return { valid: false, reason: 'الاسم طويل جدًا.' };
  // رفض أي محاولة حقن سكريبت واضحة (javascript:, onerror=, إلخ)
  if (/javascript:|on\w+\s*=|<script/i.test(raw)) {
    return { valid: false, reason: 'الاسم يحتوي على محتوى غير مسموح.' };
  }
  return { valid: true, value: clean };
}

function validateEmployeeCode(raw) {
  const clean = sanitizeName(raw); // نفس منطق التعقيم (إزالة HTML/سكريبت)
  if (!clean) return { valid: false, reason: 'الرجاء إدخال الكود الوظيفي.' };
  if (clean.length > 30) return { valid: false, reason: 'الكود الوظيفي طويل جدًا.' };
  if (/javascript:|on\w+\s*=|<script/i.test(raw)) {
    return { valid: false, reason: 'الكود الوظيفي يحتوي على محتوى غير مسموح.' };
  }
  return { valid: true, value: clean };
}

// ---------------------------------------------------------
// كشف نوع الجهاز والمتصفح ونظام التشغيل
// ---------------------------------------------------------
function detectDeviceInfo() {
  const ua = navigator.userAgent;

  let os = 'غير معروف';
  if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Mac OS X/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let browser = 'غير معروف';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/OPR\//i.test(ua)) browser = 'Opera';
  else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';

  const deviceType = /Mobi|Android/i.test(ua) ? 'هاتف محمول' : 'حاسوب/جهاز لوحي';

  return { deviceType, browser, os };
}

// ---------------------------------------------------------
// جلب عنوان IP عبر خدمة مجانية (مع تعامل مع الفشل)
// ---------------------------------------------------------
async function fetchIpAddress() {
  try {
    const res = await fetch('https://api.ipify.org?format=json');
    if (!res.ok) throw new Error('IP service failed');
    const data = await res.json();
    return data.ip || 'غير متاح';
  } catch (err) {
    return 'غير متاح';
  }
}

// ---------------------------------------------------------
// الحصول على الموقع الجغرافي بأعلى دقة
// ---------------------------------------------------------
function getGeolocation() {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject({ code: 'UNSUPPORTED', message: 'المتصفح لا يدعم تحديد الموقع الجغرافي.' });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => resolve(position),
      (error) => {
        let message = 'تعذر الحصول على الموقع.';
        if (error.code === error.PERMISSION_DENIED) {
          message = 'تم رفض إذن الوصول إلى الموقع. الرجاء السماح بالوصول من إعدادات المتصفح.';
        } else if (error.code === error.POSITION_UNAVAILABLE) {
          message = 'الموقع غير متاح حاليًا. تأكد من تفعيل خدمة GPS.';
        } else if (error.code === error.TIMEOUT) {
          message = 'انتهت مهلة تحديد الموقع. حاول مرة أخرى.';
        }
        reject({ code: error.code, message });
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  });
}

// ---------------------------------------------------------
// عرض حالة الموقع في الواجهة
// ---------------------------------------------------------
function showLocationSearching() {
  locationPanel.hidden = false;
  locationRadar.className = 'location-radar searching';
  locAccuracy.textContent = 'جارٍ البحث…';
  locCoords.textContent = '—';
  mapPreviewLink.hidden = true;
  refreshLocationBtn.hidden = true;
}

function showLocationResult(position) {
  const { latitude, longitude, accuracy } = position.coords;
  locationRadar.className = accuracy <= MAX_ACCEPTABLE_ACCURACY
    ? 'location-radar ok'
    : 'location-radar error';

  locAccuracy.innerHTML = '';
  const accSpan = document.createElement('span');
  accSpan.textContent = `${Math.round(accuracy)} متر`;
  if (accuracy > MAX_ACCEPTABLE_ACCURACY) accSpan.classList.add('warn');
  locAccuracy.appendChild(accSpan);

  locCoords.textContent = `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;

  const mapsUrl = `https://maps.google.com/?q=${latitude},${longitude}`;
  mapPreviewLink.href = mapsUrl;
  mapPreviewLink.hidden = false;
  refreshLocationBtn.hidden = false;
}

function showLocationError(message) {
  locationRadar.className = 'location-radar error';
  locAccuracy.textContent = message;
  locCoords.textContent = '—';
  mapPreviewLink.hidden = true;
  refreshLocationBtn.hidden = false;
}

// ---------------------------------------------------------
// رسائل الحالة العامة (نجاح / خطأ / معلومة)
// ---------------------------------------------------------
function showStatus(type, text) {
  statusMessage.hidden = false;
  statusMessage.className = `status-message ${type}`;
  statusMessage.textContent = text;
}

function hideStatus() {
  statusMessage.hidden = true;
}

// ---------------------------------------------------------
// تبديل حالة زر الإرسال (تحميل / تعطيل)
// ---------------------------------------------------------
function setSubmitting(state) {
  isSubmitting = state;
  submitBtn.disabled = state;
  btnSpinner.hidden = !state;
  btnLabel.textContent = state ? 'جارٍ الإرسال…' : 'إرسال الموقع';
}

function startCooldown(seconds) {
  submitBtn.disabled = true;
  let remaining = seconds;
  btnLabel.textContent = `يمكنك الإرسال بعد ${remaining} ث`;
  const interval = setInterval(() => {
    remaining -= 1;
    if (remaining <= 0) {
      clearInterval(interval);
      submitBtn.disabled = false;
      btnLabel.textContent = 'إرسال الموقع';
    } else {
      btnLabel.textContent = `يمكنك الإرسال بعد ${remaining} ث`;
    }
  }, 1000);
}

// ---------------------------------------------------------
// إعادة تحديد الموقع فقط (زر "تحديث الموقع")
// ---------------------------------------------------------
async function refreshLocation() {
  showLocationSearching();
  try {
    const position = await getGeolocation();
    currentPosition = position;
    showLocationResult(position);
  } catch (err) {
    currentPosition = null;
    showLocationError(err.message);
  }
}
refreshLocationBtn.addEventListener('click', refreshLocation);

// ---------------------------------------------------------
// بناء حمولة البيانات وإرسالها إلى Google Apps Script
// ---------------------------------------------------------
async function sendAttendance(payload) {
  // ملاحظة مهمة: Google Apps Script لا يُرجع ترويسات CORS موثوقة على
  // استجابات POST (خصوصًا بعد إعادة التوجيه الداخلية لديه)، لذلك يستخدم
  // المتصفح "no-cors" هنا لتفادي رفض الطلب بخطأ "Failed to fetch".
  // الأثر الجانبي: لا يمكننا قراءة محتوى الرد (استجابة Opaque)،
  // لذلك نعتمد على نجاح الطلب نفسه (بدون استثناء) كمؤشر على الحفظ،
  // مع العلم أن التحقق من صحة البيانات يتم بالفعل في الواجهة قبل الإرسال.
  try {
    await fetch(WEB_APP_URL, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });
  } catch (err) {
    throw new Error('تعذر الاتصال بالخادم. تأكد من اتصالك بالإنترنت وحاول مرة أخرى.');
  }

  return { success: true };
}

// ---------------------------------------------------------
// معالج إرسال النموذج الرئيسي
// ---------------------------------------------------------
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (isSubmitting) return;

  hideStatus();
  nameError.textContent = '';
  nameInput.classList.remove('invalid');
  codeError.textContent = '';
  codeInput.classList.remove('invalid');

  // 1) التحقق من الاسم
  const validation = validateName(nameInput.value);
  if (!validation.valid) {
    nameError.textContent = validation.reason;
    nameInput.classList.add('invalid');
    nameInput.focus();
    return;
  }

  // 1ب) التحقق من الكود الوظيفي
  const codeValidation = validateEmployeeCode(codeInput.value);
  if (!codeValidation.valid) {
    codeError.textContent = codeValidation.reason;
    codeInput.classList.add('invalid');
    codeInput.focus();
    return;
  }

  setSubmitting(true);

  try {
    // 2) الحصول على الموقع (إن لم يكن متاحًا بالفعل)
    showLocationSearching();
    let position;
    try {
      position = await getGeolocation();
      currentPosition = position;
      showLocationResult(position);
    } catch (geoErr) {
      showLocationError(geoErr.message);
      showStatus('error', geoErr.message);
      setSubmitting(false);
      return;
    }

    const { latitude, longitude, accuracy } = position.coords;

    // 3) رفض الإرسال إذا كانت الدقة أسوأ من الحد المسموح
    if (accuracy > MAX_ACCEPTABLE_ACCURACY) {
      showStatus('error', `دقة الموقع الحالية (${Math.round(accuracy)} متر) غير كافية. حاول التحرك لمكان مفتوح والضغط على "تحديث الموقع".`);
      setSubmitting(false);
      return;
    }

    showStatus('info', 'تم تحديد الموقع، جارٍ إرسال بيانات الحضور…');

    // 4) تجميع بيانات الوقت والتاريخ
    const now = new Date();
    const dateStr = now.toLocaleDateString('en-CA'); // YYYY-MM-DD
    const timeStr = now.toLocaleTimeString('en-GB', { hour12: false }); // HH:MM:SS
    const timestamp = now.toISOString();

    // 5) بيانات الجهاز والمتصفح
    const { deviceType, browser, os } = detectDeviceInfo();

    // 6) عنوان IP
    const ipAddress = await fetchIpAddress();

    // 7) رابط خرائط جوجل
    const mapsLink = `https://maps.google.com/?q=${latitude},${longitude}`;

    const payload = {
      employeeName: validation.value,
      employeeCode: codeValidation.value,
      date: dateStr,
      time: timeStr,
      timestamp,
      latitude,
      longitude,
      accuracy,
      mapsLink,
      ipAddress,
      deviceType,
      browser,
      os
    };

    // 8) الإرسال إلى الخادم
    await sendAttendance(payload);

    // 9) نجاح
    showStatus('success', `تم تسجيل حضور "${validation.value}" بنجاح ✅`);
    nameInput.value = '';
    codeInput.value = '';
    lastSent.hidden = false;
    lastSentTime.textContent = now.toLocaleTimeString('ar-EG', { hour12: false });

    setSubmitting(false);
    startCooldown(COOLDOWN_SECONDS);

  } catch (err) {
    showStatus('error', err.message || 'حدث خطأ غير متوقع، حاول مرة أخرى.');
    setSubmitting(false);
  }
});

// ---------------------------------------------------------
// تسجيل Service Worker (PWA)
// ---------------------------------------------------------
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('service-worker.js').catch(() => {
      /* فشل تسجيل الـ Service Worker لا يمنع عمل التطبيق */
    });
  });
}
