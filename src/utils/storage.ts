/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { DailyRecord, LabTestTemplate, Business, PeriodCashCheckRecord } from '../types';
import { DEFAULT_LAB_TESTS, DEFAULT_BUSINESSES, isLastDayOfMonth } from '../constants';
import {
  saveRecordToFirebase,
  saveLabTestsToFirebase,
  saveBusinessesToFirebase,
  savePeriodCashCheckToFirebase,
  saveReportPrefsToFirebase,
} from './firebase';

const RECORDS_KEY = 'bklabplus_records';
const LAB_TESTS_KEY = 'bklabplus_labtests';
const BUSINESSES_KEY = 'bklabplus_businesses';
const ACTIVE_BUSINESS_KEY = 'bklabplus_active_business';

// จัดการรายชื่อบริษัท / ธุรกิจ
export function loadBusinesses(): Business[] {
  try {
    const data = localStorage.getItem(BUSINESSES_KEY);
    if (!data) {
      return DEFAULT_BUSINESSES;
    }
    const parsed = JSON.parse(data);
    if (Array.isArray(parsed) && parsed.length > 0) {
      // ล้างข้อมูลดัมมี่ Fix Costs อัตโนมัติ (เช่น fix-lab-1, fix-1) ถ้าผู้ใช้ไม่ได้ตั้งใจเพิ่มเอง
      const cleaned = parsed.map((b: Business) => {
        const fc = (b.fixCosts || []).filter(
          (item) => !item.id.startsWith('fix-') || item.id.startsWith('fix-user-')
        );
        return { ...b, fixCosts: fc };
      });
      return cleaned;
    }
    return DEFAULT_BUSINESSES;
  } catch (error) {
    console.error('Error loading businesses', error);
    return DEFAULT_BUSINESSES;
  }
}

export function cacheBusinessesLocally(businesses: Business[]) {
  try {
    if (Array.isArray(businesses) && businesses.length > 0) {
      localStorage.setItem(BUSINESSES_KEY, JSON.stringify(businesses));
    }
  } catch (error) {
    console.error('Error caching businesses locally', error);
  }
}

export function saveBusinesses(businesses: Business[]) {
  try {
    localStorage.setItem(BUSINESSES_KEY, JSON.stringify(businesses));
    saveBusinessesToFirebase(businesses);
  } catch (error) {
    console.error('Error saving businesses', error);
  }
}

export function loadActiveBusinessId(): string {
  try {
    const saved = localStorage.getItem(ACTIVE_BUSINESS_KEY);
    if (saved) return saved;
    const businesses = loadBusinesses();
    return businesses[0]?.id || 'clinic-main';
  } catch (error) {
    return 'clinic-main';
  }
}

export function saveActiveBusinessId(id: string) {
  try {
    localStorage.setItem(ACTIVE_BUSINESS_KEY, id);
  } catch (error) {
    console.error('Error saving active business id', error);
  }
}

export function loadAllRecords(businessId?: string): Record<string, DailyRecord> {
  try {
    const targetBizId = businessId || 'clinic-main';
    const key = `${RECORDS_KEY}_${targetBizId}`;
    const data = localStorage.getItem(key);
    let parsed: Record<string, DailyRecord> = data ? JSON.parse(data) : {};

    // ตรวจสอบและดึงข้อมูลเดิม (Legacy records) เผื่อไว้เสมอ เพื่อไม่ให้ข้อมูลหายเวลาสลับธุรกิจไปมา
    const legacyData = localStorage.getItem(RECORDS_KEY);
    if (legacyData) {
      try {
        const legacyParsed = JSON.parse(legacyData);
        if (legacyParsed && typeof legacyParsed === 'object') {
          // ดึงเฉพาะข้อมูลของธุรกิจนั้น หรือถ้าเป็น clinic-main ให้ดึงข้อมูลทั้งหมดที่ไม่มี businessId ระบุชัดเจน
          Object.keys(legacyParsed).forEach((d) => {
            const rec = legacyParsed[d];
            if (rec) {
              const recBizId = rec.businessId || 'clinic-main';
              if (recBizId === targetBizId && !parsed[d]) {
                parsed[d] = { ...rec, businessId: targetBizId };
              }
            }
          });
        }
      } catch (err) {
        // ignore legacy parse error
      }
    }

    return parsed;
  } catch (error) {
    console.error('Error loading records', error);
    return {};
  }
}

export function saveAllRecords(records: Record<string, DailyRecord>, businessId?: string) {
  try {
    const targetBizId = businessId || 'clinic-main';
    const key = `${RECORDS_KEY}_${targetBizId}`;
    localStorage.setItem(key, JSON.stringify(records));
  } catch (error) {
    console.error('Error saving records', error);
  }
}

export function cacheRecordsByBusinessLocally(byBiz: Record<string, Record<string, DailyRecord>>) {
  try {
    Object.keys(byBiz).forEach((bizId) => {
      const bizRecords = byBiz[bizId];
      if (bizRecords && typeof bizRecords === 'object') {
        localStorage.setItem(`${RECORDS_KEY}_${bizId}`, JSON.stringify(bizRecords));
      }
    });
  } catch (error) {
    console.error('Error caching records locally', error);
  }
}

/**
 * ดึงข้อมูลเรคคอร์ดทั้งหมดแยกตามบริษัทในคราวเดียว เพื่อให้สลับไปมาได้ลื่นไหล ไม่ต้องรอ
 */
export function loadAllRecordsByBusiness(): Record<string, Record<string, DailyRecord>> {
  try {
    const businesses = loadBusinesses();
    const byBiz: Record<string, Record<string, DailyRecord>> = {};

    businesses.forEach((b) => {
      byBiz[b.id] = loadAllRecords(b.id);
    });

    if (!byBiz['clinic-main']) {
      byBiz['clinic-main'] = loadAllRecords('clinic-main');
    }

    // สแกนคีย์บันทึกทั้งหมดใน LocalStorage เผื่อมีข้อมูลธุรกิจเพิ่มเติมหรือข้อมูลที่ซิงค์จากคลาวด์
    const prefix = `${RECORDS_KEY}_`;
    for (let i = 0; i < localStorage.length; i++) {
      const storageKey = localStorage.key(i);
      if (storageKey && storageKey.startsWith(prefix)) {
        const bId = storageKey.substring(prefix.length);
        if (bId && !byBiz[bId]) {
          byBiz[bId] = loadAllRecords(bId);
        }
      }
    }

    return byBiz;
  } catch (error) {
    console.error('Error loading all records by business', error);
    return { 'clinic-main': loadAllRecords('clinic-main') };
  }
}

export function hasRecordData(rec?: DailyRecord | null): boolean {
  if (!rec) return false;
  return (
    (rec.incomeItems?.length || 0) > 0 ||
    (rec.expenseItems?.length || 0) > 0 ||
    (rec.outLabItems?.length || 0) > 0 ||
    Boolean(rec.cashCheck?.isSaved)
  );
}

/**
 * ตรวจสอบข้อมูลในเครื่องที่ยังไม่ได้ซิงค์ขึ้น Cloud Firestore และอัปโหลดเฉพาะรายการที่ยังไม่มีบนคลาวด์ (ไม่ทับข้อมูลเดิมบนคลาวด์เด็ดขาด)
 */
export function syncUnsyncedLocalRecordsToCloud(cloudByBiz: Record<string, Record<string, DailyRecord>>) {
  try {
    const localByBiz = loadAllRecordsByBusiness();
    Object.keys(localByBiz).forEach((bizId) => {
      const localBizRecs = localByBiz[bizId] || {};
      const cloudBizRecs = cloudByBiz[bizId] || {};
      Object.keys(localBizRecs).forEach((dateStr) => {
        const localRec = localBizRecs[dateStr];
        if (!hasRecordData(localRec)) return;
        const cloudRec = cloudBizRecs[dateStr];
        if (!cloudRec || !hasRecordData(cloudRec)) {
          saveRecordToFirebase(dateStr, localRec, bizId);
        }
      });
    });
  } catch (error) {
    console.error('Error backfilling local records to cloud', error);
  }
}

export function deduplicateExpenseItems(items: any[]): any[] {
  if (!items || items.length <= 1) return items || [];
  const map = new Map<string, any>();
  for (const item of items) {
    const descKey = (item.description || '').trim().toLowerCase();
    if (!descKey) {
      map.set(item.id || Math.random().toString(), item);
      continue;
    }
    if (!map.has(descKey)) {
      map.set(descKey, item);
    } else {
      const existing = map.get(descKey)!;
      if ((!existing.amount || existing.amount === 0) && item.amount && item.amount > 0) {
        map.set(descKey, item);
      }
    }
  }
  return Array.from(map.values());
}

export function loadDailyRecord(date: string, businessId?: string): DailyRecord {
  const targetBizId = businessId || 'clinic-main';
  const records = loadAllRecords(targetBizId);
  const businesses = loadBusinesses();
  const currentBiz = businesses.find((b) => b.id === targetBizId) || businesses[0];
  const fixCosts = currentBiz?.fixCosts || [];

  if (records[date]) {
    const existing = records[date];
    const cleanedExpenses = deduplicateExpenseItems(existing.expenseItems || []);

    // ถ้าเป็นวันสิ้นเดือน และมี fix costs ที่ยังไม่เคยลงใน record ให้เติมเพิ่มไว้รอ (ไม่มีรายการซ้ำเด็ดขาด)
    if (isLastDayOfMonth(date) && fixCosts.length > 0) {
      const existingNames = new Set(
        cleanedExpenses.map((item) => (item.description || '').trim().toLowerCase())
      );
      const missing = fixCosts.filter((fc) => !existingNames.has(fc.name.trim().toLowerCase()));
      if (missing.length > 0) {
        const injected = missing.map((fc, idx) => ({
          id: `fix-${fc.id || Date.now()}-${idx}`,
          description: fc.name,
          amount: fc.amount || 0,
        }));
        return {
          ...existing,
          expenseItems: deduplicateExpenseItems([...cleanedExpenses, ...injected]),
        };
      }
    }
    return {
      ...existing,
      expenseItems: cleanedExpenses,
    };
  }

  // ถ้ายังไม่มี และเป็นวันสิ้นเดือน ให้ใส่ fix costs ไว้รอเลย
  const initialExpenseItems =
    isLastDayOfMonth(date) && fixCosts.length > 0
      ? deduplicateExpenseItems(
          fixCosts.map((fc, idx) => ({
            id: `fix-${fc.id || Date.now()}-${idx}`,
            description: fc.name,
            amount: fc.amount || 0,
          }))
        )
      : [];

  return {
    date,
    businessId: targetBizId,
    incomeItems: [],
    expenseItems: initialExpenseItems,
    outLabItems: [],
    hasOutLab: true,
    cashCheck: {
      countedCash: 0,
      note: '',
      isSaved: false,
    },
  };
}

export function saveDailyRecord(date: string, record: DailyRecord, businessId?: string) {
  const targetBizId = businessId || record.businessId || 'clinic-main';
  const records = loadAllRecords(targetBizId);
  const recordWithTimestamp: DailyRecord = {
    ...record,
    businessId: targetBizId,
    date,
    updatedAt: new Date().toISOString()
  };
  records[date] = recordWithTimestamp;
  // Save locally per business
  saveAllRecords(records, targetBizId);

  // บันทึกซิงค์สำรองคีย์หลักเพื่อความเข้ากันได้
  if (targetBizId === 'clinic-main') {
    try {
      localStorage.setItem(RECORDS_KEY, JSON.stringify(records));
    } catch (e) {
      // ignore
    }
  }

  // Real-time Sync to Firebase Firestore specific to this modified record date and business!
  saveRecordToFirebase(date, recordWithTimestamp, targetBizId);
}

export function loadLabTests(): LabTestTemplate[] {
  try {
    const data = localStorage.getItem(LAB_TESTS_KEY);
    if (!data) {
      return DEFAULT_LAB_TESTS;
    }
    return JSON.parse(data);
  } catch (error) {
    console.error('Error loading lab tests', error);
    return DEFAULT_LAB_TESTS;
  }
}

export function cacheLabTestsLocally(tests: LabTestTemplate[]) {
  try {
    if (Array.isArray(tests)) {
      localStorage.setItem(LAB_TESTS_KEY, JSON.stringify(tests));
    }
  } catch (error) {
    console.error('Error caching lab tests locally', error);
  }
}

export function saveLabTests(tests: LabTestTemplate[]) {
  try {
    localStorage.setItem(LAB_TESTS_KEY, JSON.stringify(tests));
    // อัปเดตสูตรชุดตรวจไปยัง Firebase Firestore แบบเรียลไทม์ 100%
    saveLabTestsToFirebase(tests);
  } catch (error) {
    console.error('Error saving lab tests', error);
  }
}

// ตรวจสอบและบันทึกการนับเงินสดประจำช่วงเวลา / ประจำเดือน (ซิงค์คลาวด์ Firestore + แคชในเครื่อง)
export function loadPeriodCashCheck(startDate: string, endDate: string, businessId?: string): PeriodCashCheckRecord | null {
  try {
    const bId = businessId || 'clinic-main';
    const key = `bklabplus_period_cash_${bId}_${startDate}_${endDate}`;
    const data = localStorage.getItem(key);
    return data ? JSON.parse(data) : null;
  } catch (e) {
    return null;
  }
}

export function cachePeriodCashChecksLocally(checks: Record<string, PeriodCashCheckRecord>) {
  try {
    Object.values(checks).forEach((rec) => {
      if (!rec || !rec.businessId || !rec.startDate || !rec.endDate) return;
      const key = `bklabplus_period_cash_${rec.businessId}_${rec.startDate}_${rec.endDate}`;
      localStorage.setItem(key, JSON.stringify(rec));
    });
  } catch (e) {
    console.error('Error caching period cash checks locally', e);
  }
}

export function syncUnsyncedLocalPeriodCashChecksToCloud(cloudChecks: Record<string, PeriodCashCheckRecord>) {
  try {
    const prefix = 'bklabplus_period_cash_';
    for (let i = 0; i < localStorage.length; i++) {
      const storageKey = localStorage.key(i);
      if (storageKey && storageKey.startsWith(prefix) && !storageKey.startsWith('bklabplus_period_cash_history_')) {
        const raw = localStorage.getItem(storageKey);
        if (!raw) continue;
        try {
          const rec = JSON.parse(raw) as PeriodCashCheckRecord;
          if (rec && rec.businessId && rec.startDate && rec.endDate) {
            const cloudKey = `${rec.businessId}_${rec.startDate}_${rec.endDate}`;
            if (!cloudChecks[cloudKey]) {
              savePeriodCashCheckToFirebase(rec);
            }
          }
        } catch {
          // ignore invalid json
        }
      }
    }
  } catch (e) {
    console.error('Error syncing local period cash checks to cloud', e);
  }
}

export function savePeriodCashCheck(record: PeriodCashCheckRecord) {
  try {
    const key = `bklabplus_period_cash_${record.businessId}_${record.startDate}_${record.endDate}`;
    localStorage.setItem(key, JSON.stringify(record));

    // บันทึกเข้าประวัติการตรวจนับช่วงเวลา
    const historyKey = `bklabplus_period_cash_history_${record.businessId}`;
    const existingHistoryStr = localStorage.getItem(historyKey);
    let history: PeriodCashCheckRecord[] = existingHistoryStr ? JSON.parse(existingHistoryStr) : [];
    history = history.filter((h) => !(h.startDate === record.startDate && h.endDate === record.endDate));
    history.unshift(record);
    if (history.length > 50) history = history.slice(0, 50);
    localStorage.setItem(historyKey, JSON.stringify(history));

    // ซิงค์ขึ้น Firebase Cloud เพื่อไม่ให้หายเมื่อล้างแคชหรือเปลี่ยนเครื่อง
    savePeriodCashCheckToFirebase(record);
  } catch (e) {
    console.error('Error saving period cash check', e);
  }
}

// บันทึกการตั้งค่ารายงาน/หมายเหตุ/ลายเซ็น ลงทั้ง LocalStorage และ Firebase Firestore
export function saveReportPref(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
    saveReportPrefsToFirebase({ [key]: value });
  } catch (e) {
    console.error('Error saving report pref', e);
  }
}

export function cacheReportPrefsLocally(values: Record<string, string>) {
  try {
    Object.entries(values).forEach(([k, v]) => {
      if (k && typeof v === 'string') {
        localStorage.setItem(k, v);
      }
    });
  } catch (e) {
    console.error('Error caching report prefs locally', e);
  }
}

/**
 * ส่งออกข้อมูลทั้งหมดของระบบในรูปแบบ JSON สำหรับสำรองข้อมูลระยะยาว 20-50 ปี
 */
export function exportAllDataBackup(): { jsonString: string; stats: { totalDays: number; totalBusinesses: number; totalLabTests: number; sizeBytes: number } } {
  const businesses = loadBusinesses();
  const labTests = loadLabTests();
  const allRecordsByBiz = loadAllRecordsByBusiness();

  let totalDays = 0;
  Object.values(allRecordsByBiz).forEach((bizRecords) => {
    totalDays += Object.keys(bizRecords).length;
  });

  const backupPayload = {
    appVersion: '2.0-bklabplus',
    exportDate: new Date().toISOString(),
    systemInfo: {
      storageEngine: 'Firestore & Offline LocalCache',
      recommendedMaxRetentionYears: '50+ Years',
    },
    businesses,
    labTests,
    recordsByBusiness: allRecordsByBiz,
  };

  const jsonString = JSON.stringify(backupPayload, null, 2);
  const sizeBytes = new Blob([jsonString]).size;

  return {
    jsonString,
    stats: {
      totalDays,
      totalBusinesses: businesses.length,
      totalLabTests: labTests.length,
      sizeBytes,
    },
  };
}

/**
 * นำเข้าข้อมูลจากไฟล์สำรอง JSON กู้คืนกลับเข้าระบบทั้ง LocalStorage และ Firebase
 */
export function restoreDataBackup(jsonString: string): { success: boolean; message: string; stats?: any } {
  try {
    const data = JSON.parse(jsonString);
    if (!data || typeof data !== 'object') {
      return { success: false, message: 'รูปแบบไฟล์ไม่ถูกต้อง กรุณาเลือกไฟล์สำรอง JSON ของระบบ BKLAB+' };
    }

    // กู้คืนข้อมูลธุรกิจ (Businesses)
    if (Array.isArray(data.businesses) && data.businesses.length > 0) {
      saveBusinesses(data.businesses);
    }

    // กู้คืนชุดตรวจ (Lab Tests)
    if (Array.isArray(data.labTests)) {
      saveLabTests(data.labTests);
    }

    // กู้คืนบันทึกรายวัน (Records by Business)
    let restoredCount = 0;
    if (data.recordsByBusiness && typeof data.recordsByBusiness === 'object') {
      Object.keys(data.recordsByBusiness).forEach((bizId) => {
        const bizRecords = data.recordsByBusiness[bizId];
        if (bizRecords && typeof bizRecords === 'object') {
          const bizKey = `${RECORDS_KEY}_${bizId}`;
          localStorage.setItem(bizKey, JSON.stringify(bizRecords));

          Object.keys(bizRecords).forEach((d) => {
            const rec = bizRecords[d];
            if (rec) {
              saveRecordToFirebase(d, rec, bizId);
              restoredCount++;
            }
          });
        }
      });
    }

    return {
      success: true,
      message: `กู้คืนข้อมูลสำเร็จ! นำเข้าข้อมูลรายวันแล้ว ${restoredCount} รายการ`,
      stats: {
        restoredDays: restoredCount,
        exportDate: data.exportDate || 'ไม่ระบุ',
      },
    };
  } catch (err: any) {
    return { success: false, message: 'เกิดข้อผิดพลาดในการอ่านไฟล์: ' + (err.message || 'Unknown error') };
  }
}


