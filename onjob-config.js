// =========================================================================
// ملف الربط الموحد لموديول On-Job داخل المشروع الأساسي (نظام إدارة التعليم والتطوير)
// - المصادقة (Auth) + الصلاحيات (users) + الموظفون (employees): تُقرأ تلقائياً من ./database.js
// - تخزين وقراءة بيانات On-Job (sessions / courses / counters / settings): على Firebase مستقل (on-job-ef84b)
// =========================================================================

import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-app.js";
import { getAuth, signInAnonymously, signOut } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-auth.js";
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";

// استيراد Auth و DB مباشرة من المشروع الأساسي (بدون أي كلمة مرور في الكود!)
import { auth as mainAuth, DB as mainDB } from "./database.js";

// بيانات مشروع Firebase المستقل الخاص بتخزين تدريبات On-Job فقط
export const ONJOB_FIREBASE_CONFIG = {
  apiKey: "AIzaSyAblCSxzSXYC5MtVZRteuFAO_dOdoyCTHc",
  authDomain: "on-job-ef84b.firebaseapp.com",
  projectId: "on-job-ef84b",
  storageBucket: "on-job-ef84b.firebasestorage.app",
  messagingSenderId: "1073655071927",
  appId: "1:1073655071927:web:82a6d294569ddb3c1df932",
  measurementId: "G-JHY2HZFE1B",
};

// تهيئة تطبيق مستقل لتخزين On-Job لا يتعارض مع [DEFAULT] الخاص بالمشروع الأساسي
export const onjobApp =
  getApps().find((a) => a.name === "onjobStorage") ||
  initializeApp(ONJOB_FIREBASE_CONFIG, "onjobStorage");

export const onjobAuth = getAuth(onjobApp);

let _onjobDb;
try {
  _onjobDb = initializeFirestore(onjobApp, {
    localCache: persistentLocalCache({
      tabManager: persistentMultipleTabManager(),
    }),
  });
} catch {
  _onjobDb = getFirestore(onjobApp);
}

// db => قاعدة بيانات تخزين On-Job (on-job-ef84b)
// auth => مصادقة المشروع الأساسي (database.js)
export const db = _onjobDb;
export const auth = mainAuth;
export { mainDB };

// UIDs إضافية للأدمن احتياطياً (بجانب حقل role === 'Admin' / 'admin' في المشروع الأساسي)
const EXTRA_ADMIN_UIDS = [
  "Td73OQ65hPXSQXF00p7E8d94Kca2"
];

/**
 * فتح جلسة قراءة/كتابة تلقائية آمنة على مشروع تخزين On-Job (on-job-ef84b)
 * عبر Anonymous Auth بدون كتابة أي إيميل أو باسورد في الكود.
 * يتطلب فقط تفعيل Anonymous في Firebase Console لمشروع on-job-ef84b.
 */
let _onjobAuthPromise = null;
export async function ensureOnJobStorageSession() {
  if (onjobAuth.currentUser) return onjobAuth.currentUser;
  if (!_onjobAuthPromise) {
    _onjobAuthPromise = signInAnonymously(onjobAuth)
      .then((cred) => cred.user)
      .catch((err) => {
        _onjobAuthPromise = null;
        if (err?.code === "auth/admin-restricted-operation" || err?.code === "auth/operation-not-allowed") {
          throw new Error(
            "يرجى تفعيل Anonymous Sign-in في مشروع on-job-ef84b (Firebase Console → Authentication → Sign-in method → Anonymous → Enable)."
          );
        }
        throw err;
      });
  }
  return _onjobAuthPromise;
}

/**
 * التحقق التلقائي من ملف المستخدم وصلاحية الأدمن مباشرة من كولكشن users في المشروع الأساسي
 */
export async function getMainUserProfile(fbUser, force = false) {
  if (!fbUser) return null;
  const cacheKey = `ojt_main_profile_${fbUser.uid}`;
  if (!force) {
    try {
      const cached = sessionStorage.getItem(cacheKey);
      if (cached) return JSON.parse(cached);
    } catch {}
  }

  let data = null;
  try {
    data = await mainDB.get("users", fbUser.uid);
  } catch (err) {
    console.warn("mainDB.get('users') warning:", err);
  }

  const roleRaw = String(data?.role || "staff").trim().toLowerCase();
  const perms = Array.isArray(data?.permissions) ? data.permissions : [];
  const isAdmin =
    roleRaw === "admin" ||
    EXTRA_ADMIN_UIDS.includes(fbUser.uid) ||
    perms.includes("onjob_admin");

  const profile = {
    uid: fbUser.uid,
    email: fbUser.email || data?.email || "",
    displayName: data?.displayName || data?.name || fbUser.displayName || (fbUser.email ? fbUser.email.split("@")[0] : "مستخدم"),
    department: data?.department || "",
    role: isAdmin ? "admin" : "staff",
    isAdmin,
    active: data?.active !== false,
  };

  try {
    sessionStorage.setItem(cacheKey, JSON.stringify(profile));
  } catch {}
  return profile;
}

/**
 * قراءة جميع الموظفين تلقائياً (النشطون + المستقيلون Left للحفاظ على سجلهم التدريبي)
 * من المشروع الأساسي عبر database.js مع كاش محلي فائق السرعة
 */
const EMP_CACHE_KEY = "ojt_main_employees_all_v1";
const EMP_META_KEY = "ojt_main_employees_meta_v1";
const EMP_CACHE_HOURS = 12;

function normalizeMainEmployee(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id ?? raw.employee_id ?? raw.Employee_ID ?? "").trim();
  const fullName = String(raw.fullName ?? raw.full_name ?? raw.FullName ?? raw.name ?? raw.Name ?? "").trim();
  if (!id || !fullName) return null;
  const statusStr = String(raw.status ?? raw.Status ?? "Active").trim();
  const isLeft = statusStr.toLowerCase() === "left" || statusStr === "مستقيل";
  return {
    id,
    name: fullName,
    fullName,
    department: String(raw.department ?? raw.Dep ?? raw.Department ?? "").trim(),
    position: String(raw.position ?? raw.Position ?? "").trim(),
    level: String(raw.level ?? raw.Level ?? "").trim(),
    phone: String(raw.phone ?? raw.Phone ?? "").trim(),
    hireDate: String(raw.hireDate ?? raw.hire_date ?? "").trim(),
    status: isLeft ? "Left" : "Active",
    isLeft,
  };
}

export async function getAllEmployeesIncludingLeft(force = false) {
  if (!force) {
    try {
      const meta = JSON.parse(localStorage.getItem(EMP_META_KEY) || "null");
      const cached = JSON.parse(localStorage.getItem(EMP_CACHE_KEY) || "null");
      if (Array.isArray(cached) && cached.length && meta?.ts && Date.now() - meta.ts < EMP_CACHE_HOURS * 3600 * 1000) {
        return cached;
      }
    } catch {}
  }

  if (force && typeof mainDB.refresh === "function") {
    try {
      localStorage.removeItem("db_cache_employees");
      localStorage.removeItem("db_cache_meta_employees");
      await mainDB.refresh("employees");
    } catch (e) {
      console.warn("mainDB.refresh warning:", e);
    }
  }

  const rawList = (await mainDB.getAll("employees")) || [];
  const map = new Map();
  rawList.forEach((item) => {
    const norm = normalizeMainEmployee(item);
    if (norm) map.set(norm.id, norm);
  });

  const list = Array.from(map.values()).sort((a, b) =>
    String(a.id).localeCompare(String(b.id), undefined, { numeric: true })
  );

  try {
    localStorage.setItem(EMP_CACHE_KEY, JSON.stringify(list));
    localStorage.setItem(
      EMP_META_KEY,
      JSON.stringify({
        ts: Date.now(),
        syncedAtISO: new Date().toISOString(),
        totalCount: list.length,
        activeCount: list.filter((e) => !e.isLeft).length,
        leftCount: list.filter((e) => e.isLeft).length,
      })
    );
  } catch {}

  return list;
}

export function getEmployeesSyncMeta() {
  try {
    return JSON.parse(localStorage.getItem(EMP_META_KEY) || "null");
  } catch {
    return null;
  }
}

export async function logoutAll() {
  try {
    Object.keys(sessionStorage).forEach((k) => {
      if (k.startsWith("ojt_")) sessionStorage.removeItem(k);
    });
  } catch {}
  await Promise.allSettled([signOut(mainAuth), signOut(onjobAuth)]);
}
