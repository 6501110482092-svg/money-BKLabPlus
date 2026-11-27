import { initializeApp } from 'firebase/app';
import { 
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  doc, 
  setDoc, 
  getDocFromServer,
  onSnapshot, 
  collection
} from 'firebase/firestore';
import { 
  getAuth, 
  GoogleAuthProvider, 
  signInWithPopup, 
  signOut, 
  User 
} from 'firebase/auth';
import { DailyRecord, LabTestTemplate, Business, PeriodCashCheckRecord } from '../types';
import appletConfig from '../../firebase-applet-config.json';

// ตรวจสอบว่ามีการใส่คีย์ตั้งค่า Firebase ส่วนตัวใน Environment Variables หรือไม่
const metaEnv = (import.meta as any).env || {};
const customApiKey = metaEnv.VITE_FIREBASE_API_KEY;

const firebaseConfig = customApiKey ? {
  apiKey: metaEnv.VITE_FIREBASE_API_KEY,
  authDomain: metaEnv.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: metaEnv.VITE_FIREBASE_PROJECT_ID,
  storageBucket: metaEnv.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: metaEnv.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: metaEnv.VITE_FIREBASE_APP_ID,
} : appletConfig;

// Initialize Firebase App
const app = initializeApp(firebaseConfig);

// Initialize Firestore (ใช้ Custom Database ID ของผู้ใช้หากระบุไว้ หรือใช้ค่าจาก appletConfig)
const databaseId = customApiKey 
  ? (metaEnv.VITE_FIREBASE_DATABASE_ID || undefined)
  : (appletConfig as any).firestoreDatabaseId;

function initFirestoreDb() {
  try {
    return initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      databaseId
    );
  } catch {
    return databaseId ? getFirestore(app, databaseId) : getFirestore(app);
  }
}

export const db = initFirestoreDb();

// Log ข้อมูลการเชื่อมต่อเพื่อช่วยในการตรวจสอบ
console.log(`[Firebase Connection] Initialized using ${customApiKey ? 'Custom Personal Firebase Project' : 'AI Studio Managed Sandbox'} (Project ID: ${firebaseConfig.projectId || 'N/A'})`);


// Initialize Firebase Authentication
export const auth = getAuth(app);

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
testConnection();

// Google Auth Provider
const googleProvider = new GoogleAuthProvider();

/**
 * ล็อกอินเข้าใช้งานด้วย Google Gmail (signInWithPopup สำหรับ iframe และอุปกรณ์ทั่วไป)
 */
export async function signInWithGoogle(): Promise<User> {
  try {
    const result = await signInWithPopup(auth, googleProvider);
    return result.user;
  } catch (err) {
    console.error('Error signing in with Google:', err);
    throw err;
  }
}

/**
 * ออกจากระบบลบเซสชันคลื่นสัญญาณคลาวด์
 */
export async function logoutUser(): Promise<void> {
  try {
    await signOut(auth);
  } catch (err) {
    console.error('Error logging out:', err);
    throw err;
  }
}


/**
 * อัปโหลดหรืออัปเดตข้อมูลของวันนั้นๆ ไปยัง Firebase Firestore ในแบบเรียลไทม์
 * แยกสมุดบันทึกตามธุรกิจ/บริษัท (Doc ID: `${businessId}_${date}`)
 */
export async function saveRecordToFirebase(date: string, record: DailyRecord, businessId?: string) {
  const targetBusinessId = businessId || record.businessId || 'clinic-main';
  const docId = `${targetBusinessId}_${date}`;
  const path = `records/${docId}`;
  try {
    const docRef = doc(db, 'records', docId);
    await setDoc(docRef, {
      ...record,
      businessId: targetBusinessId,
      date,
      updatedAt: new Date().toISOString()
    });
  } catch (err: any) {
    if (err?.code === 'permission-denied' || String(err?.message).includes('Missing or insufficient permissions')) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
    console.error(`[Firestore Write] ERROR: Failed to write record for date ${date}:`, err);
  }
}

/**
 * เซฟตั้งค่าชุดตรวจแล็บ (templates) ไปยัง Firebase Firestore ในแบบเรียลไทม์
 */
export async function saveLabTestsToFirebase(tests: LabTestTemplate[]) {
  const path = 'settings/labtests';
  try {
    const docRef = doc(db, 'settings', 'labtests');
    await setDoc(docRef, { tests });
  } catch (err: any) {
    if (err?.code === 'permission-denied' || String(err?.message).includes('Missing or insufficient permissions')) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
    console.error('[Firestore Write] ERROR: Failed to write lab tests settings:', err);
  }
}

/**
 * เซฟรายชื่อบริษัท / ธุรกิจ ไปยัง Firebase Firestore ในแบบเรียลไทม์
 */
export async function saveBusinessesToFirebase(businesses: Business[]) {
  const path = 'settings/businesses';
  try {
    const docRef = doc(db, 'settings', 'businesses');
    await setDoc(docRef, { 
      list: businesses,
      updatedAt: new Date().toISOString()
    });
  } catch (err: any) {
    if (err?.code === 'permission-denied' || String(err?.message).includes('Missing or insufficient permissions')) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
    console.error('[Firestore Write] ERROR: Failed to write businesses settings:', err);
  }
}

/**
 * ซิงค์แบบเรียลไทม์: สมัครรับข้อมูลจาก Firestore records collection
 * คืนค่าทั้งแบบแยกตามบริษัท (recordsByBusiness) และแบบรวม (flatRecords)
 */
export function subscribeToRecords(
  onUpdate: (
    recordsByBusiness: Record<string, Record<string, DailyRecord>>,
    flatRecords: Record<string, DailyRecord>
  ) => void,
  onError?: (err: unknown) => void
) {
  const colRef = collection(db, 'records');
  return onSnapshot(colRef, (snapshot) => {
    const recordsByBusiness: Record<string, Record<string, DailyRecord>> = {};
    const flatRecords: Record<string, DailyRecord> = {};

    snapshot.forEach((docSnap) => {
      const data = docSnap.data() as DailyRecord;
      flatRecords[docSnap.id] = data;

      // สกัด businessId และ date รองรับทั้งระบบใหม่ (${businessId}_${date}) และข้อมูลเก่า (${date})
      let bId = data.businessId;
      let recDate = data.date;

      if (!bId) {
        if (docSnap.id.includes('_')) {
          const firstUnderscore = docSnap.id.indexOf('_');
          bId = docSnap.id.substring(0, firstUnderscore);
          recDate = docSnap.id.substring(firstUnderscore + 1);
        } else {
          // ข้อมูลประวัติเดิมที่บันทึกไว้ก่อนมีระบบแยกบริษัท จะจัดเข้าธุรกิจหลักเริ่มต้น
          bId = 'clinic-main';
          recDate = docSnap.id;
        }
      }

      if (!recDate) {
        recDate = docSnap.id;
      }

      if (!recordsByBusiness[bId]) {
        recordsByBusiness[bId] = {};
      }

      recordsByBusiness[bId][recDate] = {
        ...data,
        date: recDate,
        businessId: bId,
      };
    });

    onUpdate(recordsByBusiness, flatRecords);
  }, (err: any) => {
    console.warn('Firestore records subscription offline or warning:', err);
    if (err?.code === 'permission-denied' || String(err?.message).includes('Missing or insufficient permissions')) {
      try {
        handleFirestoreError(err, OperationType.LIST, 'records');
      } catch (e) {
        onError?.(e);
      }
      return;
    }
    onError?.(err);
  });
}

/**
 * ซิงค์แบบเรียลไทม์: สมัครรับข้อมูลกำหนดค่าชุดตรวจจาก Firestore settings
 */
export function subscribeToLabTests(
  onUpdate: (tests: LabTestTemplate[]) => void,
  onError?: (err: unknown) => void
) {
  const docRef = doc(db, 'settings', 'labtests');
  return onSnapshot(docRef, (snapshot) => {
    if (snapshot.exists()) {
      const data = snapshot.data();
      if (data && Array.isArray(data.tests)) {
        onUpdate(data.tests);
      }
    }
  }, (err: any) => {
    console.warn('Firestore settings subscription offline or warning:', err);
    if (err?.code === 'permission-denied' || String(err?.message).includes('Missing or insufficient permissions')) {
      try {
        handleFirestoreError(err, OperationType.GET, 'settings/labtests');
      } catch (e) {
        onError?.(e);
      }
      return;
    }
    onError?.(err);
  });
}

/**
 * ซิงค์แบบเรียลไทม์: สมัครรับข้อมูลรายชื่อบริษัท/ธุรกิจจาก Firestore settings
 */
export function subscribeToBusinesses(
  onUpdate: (businesses: Business[]) => void,
  onError?: (err: unknown) => void,
  onInitialSettled?: () => void
) {
  const docRef = doc(db, 'settings', 'businesses');
  let settled = false;
  return onSnapshot(docRef, (snapshot) => {
    if (snapshot.exists()) {
      const data = snapshot.data();
      if (data && Array.isArray(data.list) && data.list.length > 0) {
        onUpdate(data.list);
      }
    }
    if (!settled) {
      settled = true;
      onInitialSettled?.();
    }
  }, (err: any) => {
    console.warn('Firestore businesses subscription offline or warning:', err);
    if (!settled) {
      settled = true;
      onInitialSettled?.();
    }
    if (err?.code === 'permission-denied' || String(err?.message).includes('Missing or insufficient permissions')) {
      try {
        handleFirestoreError(err, OperationType.GET, 'settings/businesses');
      } catch (e) {
        onError?.(e);
      }
      return;
    }
    onError?.(err);
  });
}

/**
 * บันทึกผลการตรวจนับเงินสดประจำช่วงเวลา / ประจำเดือน ลง Firebase Firestore
 */
export async function savePeriodCashCheckToFirebase(record: PeriodCashCheckRecord) {
  const path = 'settings/periodCashChecks';
  const key = `${record.businessId}_${record.startDate}_${record.endDate}`;
  try {
    const docRef = doc(db, 'settings', 'periodCashChecks');
    await setDoc(
      docRef,
      {
        checks: {
          [key]: record,
        },
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
  } catch (err: any) {
    if (err?.code === 'permission-denied' || String(err?.message).includes('Missing or insufficient permissions')) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
    console.error('[Firestore Write] ERROR: Failed to write period cash check:', err);
  }
}

/**
 * ซิงค์แบบเรียลไทม์: รับข้อมูลการตรวจนับเงินสดประจำช่วงเวลาจาก Firestore
 */
export function subscribeToPeriodCashChecks(
  onUpdate: (checks: Record<string, PeriodCashCheckRecord>) => void,
  onError?: (err: unknown) => void
) {
  const docRef = doc(db, 'settings', 'periodCashChecks');
  return onSnapshot(docRef, (snapshot) => {
    if (snapshot.exists()) {
      const data = snapshot.data();
      if (data && data.checks && typeof data.checks === 'object') {
        onUpdate(data.checks as Record<string, PeriodCashCheckRecord>);
      }
    }
  }, (err: any) => {
    console.warn('Firestore periodCashChecks subscription offline or warning:', err);
    if (err?.code === 'permission-denied' || String(err?.message).includes('Missing or insufficient permissions')) {
      try {
        handleFirestoreError(err, OperationType.GET, 'settings/periodCashChecks');
      } catch (e) {
        onError?.(e);
      }
      return;
    }
    onError?.(err);
  });
}

/**
 * บันทึกข้อความหมายเหตุ, ลายเซ็น, หัวข้อรายงาน ลง Firebase Firestore
 */
export async function saveReportPrefsToFirebase(prefs: Record<string, string>) {
  const path = 'settings/reportPrefs';
  try {
    const docRef = doc(db, 'settings', 'reportPrefs');
    await setDoc(
      docRef,
      {
        values: prefs,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
  } catch (err: any) {
    if (err?.code === 'permission-denied' || String(err?.message).includes('Missing or insufficient permissions')) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
    console.error('[Firestore Write] ERROR: Failed to write report prefs:', err);
  }
}

/**
 * ซิงค์แบบเรียลไทม์: รับข้อความหมายเหตุ, ลายเซ็น, หัวข้อรายงานจาก Firestore
 */
export function subscribeToReportPrefs(
  onUpdate: (values: Record<string, string>) => void,
  onError?: (err: unknown) => void
) {
  const docRef = doc(db, 'settings', 'reportPrefs');
  return onSnapshot(docRef, (snapshot) => {
    if (snapshot.exists()) {
      const data = snapshot.data();
      if (data && data.values && typeof data.values === 'object') {
        onUpdate(data.values as Record<string, string>);
      }
    }
  }, (err: any) => {
    console.warn('Firestore reportPrefs subscription offline or warning:', err);
    if (err?.code === 'permission-denied' || String(err?.message).includes('Missing or insufficient permissions')) {
      try {
        handleFirestoreError(err, OperationType.GET, 'settings/reportPrefs');
      } catch (e) {
        onError?.(e);
      }
      return;
    }
    onError?.(err);
  });
}
