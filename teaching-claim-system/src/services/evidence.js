import {
  getIdToken,
} from "./auth";

import {
  registerClaimEvidenceBatch,
} from "./api";

const API_URL =
  import.meta.env.VITE_API_URL?.replace(
    /\/$/,
    ""
  );

const MAX_FILE_SIZE =
  10 * 1024 * 1024;

const ALLOWED_TYPES =
  new Set([
    "application/pdf",
    "image/jpeg",
    "image/png",
  ]);

function getContentType(
  file
) {
  if (file.type) {
    return file.type;
  }

  const name =
    file.name.toLowerCase();

  if (
    name.endsWith(".pdf")
  ) {
    return "application/pdf";
  }

  if (
    name.endsWith(".jpg") ||
    name.endsWith(".jpeg")
  ) {
    return "image/jpeg";
  }

  if (
    name.endsWith(".png")
  ) {
    return "image/png";
  }

  return "";
}

async function readJson(
  response
) {
  const text =
    await response.text();

  if (!text) {
    return null;
  }

  try {
    return JSON.parse(text);
  } catch {
    return {
      message: text,
    };
  }
}

export async function uploadClaimEvidence(
  claimId,
  file,
  category = "supporting"
) {
  if (!API_URL) {
    throw new Error(
      "VITE_API_URL is not configured"
    );
  }

  if (!claimId) {
    throw new Error(
      "CLAIM_ID_REQUIRED"
    );
  }

  if (!file) {
    throw new Error(
      "FILE_REQUIRED"
    );
  }

  if (
    file.size >
    MAX_FILE_SIZE
  ) {
    throw new Error(
      "ไฟล์ต้องมีขนาดไม่เกิน 10 MB"
    );
  }

  const contentType =
    getContentType(file);

  if (
    !ALLOWED_TYPES.has(
      contentType
    )
  ) {
    throw new Error(
      "รองรับเฉพาะ PDF, JPG และ PNG"
    );
  }

  const token =
    await getIdToken();

  if (!token) {
    throw new Error(
      "NO_AUTH_TOKEN"
    );
  }

  /*
   * STEP 1
   * ขอ Presigned URL
   */
  const presignPath =
    `/api/claims/${encodeURIComponent(
      claimId
    )}/evidence/upload-url`;

  const presignBody =
    JSON.stringify({
      fileName:
        file.name,

      contentType,

      fileSize:
        file.size,

      // signed_form = เอกสารลงนาม · supporting = หลักฐานประกอบ
      evidenceType:
        category,
    });

  console.log(
    `[API] POST ${presignPath} body:`,
    presignBody
  );

  const presignResponse =
    await fetch(
      `${API_URL}${presignPath}`,
      {
        method: "POST",

        headers: {
          "Content-Type":
            "application/json",

          Authorization:
            token,
        },

        body:
          presignBody,
      }
    );

  const presignData =
    await readJson(
      presignResponse
    );

  console.log(
    `[API] POST ${presignPath} → ${presignResponse.status}`,
    presignData
  );

  if (
    !presignResponse.ok
  ) {
    throw new Error(
      presignData?.message ||
      `Cannot create upload URL (${presignResponse.status})`
    );
  }

  if (
    !presignData?.uploadUrl
  ) {
    throw new Error(
      "Backend did not return uploadUrl"
    );
  }

  /*
   * STEP 2
   * PUT file → S3
   *
   * ห้ามใส่ Cognito Authorization
   * ใน request นี้
   */
  const uploadResponse =
    await fetch(
      presignData.uploadUrl,
      {
        method: "PUT",

        headers: {
          "Content-Type":
            contentType,
        },

        body: file,
      }
    );

  if (
    !uploadResponse.ok
  ) {
    throw new Error(
      `S3_UPLOAD_FAILED_${uploadResponse.status}`
    );
  }

  return {
    evidenceId:
      presignData.evidenceId,

    claimId:
      presignData.claimId ||
      claimId,

    objectKey:
      presignData.objectKey,

    fileName:
      file.name,

    contentType,

    fileSize:
      file.size,

    category,

    eTag:
      uploadResponse.headers.get(
        "ETag"
      ),
  };
}

/*
 * อัปโหลดหลายไฟล์ต่อ 1 คำขอ (ทีละไฟล์ตามลำดับ)
 * ไม่หยุดทั้งชุดเมื่อบางไฟล์พลาด — คืน { uploaded, failed } ให้ผู้เรียกแจ้งผู้ใช้
 */
export async function uploadClaimEvidenceFiles(claimId, files = []) {
  const uploaded = [];
  const failed = [];

  for (const file of files) {
    try {
      uploaded.push(await uploadClaimEvidence(claimId, file));
    } catch (error) {
      failed.push({
        fileName: file?.name || "",
        message: error?.message || "อัปโหลดไม่สำเร็จ",
      });
    }
  }

  return { uploaded, failed };
}

/*
 * =====================
 * แนบหลายไฟล์แบบ batch (V6-03)
 *
 * เดิม: ไฟล์ละ 3 request (ขอ URL -> PUT S3 -> ลงทะเบียน) ทุกไฟล์พร้อมกัน
 *       แนบ N ไฟล์ = 2N request ไป API (+ preflight) และ Lambda ต้องเปิด instance ใหม่หลายตัวพร้อมกัน
 * ใหม่: ขอ URL ทุกไฟล์ใน request เดียว -> PUT S3 ทุกไฟล์พร้อมกัน -> ลงทะเบียนทุกไฟล์ใน request เดียว
 *       แนบกี่ไฟล์ก็ใช้ 2 request ไป API (ส่งครั้งละไม่เกิน BATCH_SIZE ไฟล์)
 * =====================
 */

const BATCH_SIZE = 10; // ต้องไม่เกิน MAX_BATCH ของ Lambda ทั้งสองตัว

function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) {
    out.push(list.slice(i, i + size));
  }
  return out;
}

// ตรวจไฟล์ก่อนส่ง (เหมือน uploadClaimEvidence) คืน contentType หรือโยน error
function checkEvidenceFile(file) {
  if (!file) {
    throw new Error("FILE_REQUIRED");
  }

  if (file.size > MAX_FILE_SIZE) {
    throw new Error("ไฟล์ต้องมีขนาดไม่เกิน 10 MB");
  }

  const contentType = getContentType(file);

  if (!ALLOWED_TYPES.has(contentType)) {
    throw new Error("รองรับเฉพาะ PDF, JPG และ PNG");
  }

  return contentType;
}

// ขอ presigned PUT URL ของหลายไฟล์ใน request เดียว -> [{ evidenceId, claimId, objectKey, uploadUrl }]
async function requestUploadUrls(claimId, items) {
  if (!API_URL) {
    throw new Error("VITE_API_URL is not configured");
  }

  const token = await getIdToken();

  if (!token) {
    throw new Error("NO_AUTH_TOKEN");
  }

  const response = await fetch(
    `${API_URL}/api/claims/${encodeURIComponent(claimId)}/evidence/upload-url`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: token,
      },
      body: JSON.stringify({
        files: items.map((item) => ({
          fileName: item.file.name,
          contentType: item.contentType,
          fileSize: item.file.size,
          // signed_form = เอกสารลงนาม · supporting = หลักฐานประกอบ
          evidenceType: item.category,
        })),
      }),
    }
  );

  const data = await readJson(response);

  if (!response.ok) {
    throw new Error(
      data?.message || `Cannot create upload URL (${response.status})`
    );
  }

  if (!Array.isArray(data?.files) || data.files.length !== items.length) {
    throw new Error("Backend did not return upload URLs");
  }

  return data.files;
}

// PUT ไฟล์ขึ้น S3 ตรง (ห้ามใส่ Cognito Authorization) คืนข้อมูลสำหรับลงทะเบียน
async function putEvidenceToS3(claimId, presigned, item) {
  const response = await fetch(presigned.uploadUrl, {
    method: "PUT",
    headers: {
      "Content-Type": item.contentType,
    },
    body: item.file,
  });

  if (!response.ok) {
    throw new Error(`S3_UPLOAD_FAILED_${response.status}`);
  }

  return {
    evidenceId: presigned.evidenceId,
    claimId: presigned.claimId || claimId,
    objectKey: presigned.objectKey,
    fileName: item.file.name,
    contentType: item.contentType,
    fileSize: item.file.size,
    category: item.category,
    eTag: response.headers.get("ETag"),
  };
}

/*
 * อัปโหลดไป S3 + บันทึก metadata ลงฐานข้อมูล และไม่หยุดทั้งชุดเมื่อบางไฟล์พลาด
 *
 * ต้อง register ทุกไฟล์ที่ขึ้น S3 สำเร็จเสมอ ไม่เช่นนั้นไฟล์จะอยู่ใน bucket
 * แต่หน้ารายละเอียดคำขอมองไม่เห็น (GET /evidence อ่านจาก metadata ในฐานข้อมูล)
 *
 * entries: File หรือรายการที่ล้มเหลวจากรอบก่อน ({ file, category, uploaded })
 *   - ถ้ารอบก่อนอัปโหลดขึ้น S3 แล้วแต่ register พลาด → รอบนี้ register ซ้ำอย่างเดียว ไม่อัปโหลดซ้ำ
 *
 * คืน { registered: [evidence], failed: [{ file, category, fileName, message, stage, uploaded }] }
 * (รูปแบบเดิม) failed เก็บ File ไว้ เพื่อให้ผู้ใช้กด "ลองอีกครั้ง" ได้โดยไม่ต้องเลือกไฟล์ใหม่
 */
export async function uploadAndRegisterEvidence(claimId, entries = []) {
  const items = entries.map((entry) => {
    // entry: File | { file, category, uploaded? }
    const isFile = entry instanceof File;

    return {
      file: isFile ? entry : entry?.file,
      category: isFile ? "supporting" : entry?.category || "supporting",
      uploaded: isFile ? null : entry?.uploaded || null,
      contentType: null,
      presigned: null,
      stage: "upload",
      error: null,
    };
  });

  const fail = (item, stage, error, fallback) => {
    item.stage = stage;
    item.error = error?.data?.message || error?.message || fallback;
  };

  // 1) ตรวจไฟล์ที่ยังไม่ได้อัปโหลด
  for (const item of items) {
    if (item.uploaded) continue;

    try {
      item.contentType = checkEvidenceFile(item.file);
    } catch (error) {
      fail(item, "upload", error, "อัปโหลดไม่สำเร็จ");
    }
  }

  // 2) ขอ URL อัปโหลดของทุกไฟล์ใน request เดียว
  const toUpload = items.filter((item) => !item.uploaded && !item.error);

  for (const group of chunk(toUpload, BATCH_SIZE)) {
    try {
      const urls = await requestUploadUrls(claimId, group);
      group.forEach((item, k) => {
        item.presigned = urls[k];
      });
    } catch (error) {
      group.forEach((item) => fail(item, "upload", error, "อัปโหลดไม่สำเร็จ"));
    }
  }

  // 3) PUT ทุกไฟล์ขึ้น S3 พร้อมกัน
  await Promise.all(
    toUpload
      .filter((item) => item.presigned && !item.error)
      .map(async (item) => {
        try {
          item.uploaded = await putEvidenceToS3(claimId, item.presigned, item);
        } catch (error) {
          fail(item, "upload", error, "อัปโหลดไม่สำเร็จ");
        }
      })
  );

  // 4) ลงทะเบียนทุกไฟล์ที่ขึ้น S3 แล้วใน request เดียว (รวมไฟล์ที่ค้างจากรอบก่อน)
  const toRegister = items.filter((item) => item.uploaded && !item.error);

  for (const group of chunk(toRegister, BATCH_SIZE)) {
    try {
      const data = await registerClaimEvidenceBatch(
        claimId,
        group.map((item) => item.uploaded)
      );
      const results = Array.isArray(data?.results) ? data.results : [];

      group.forEach((item, k) => {
        if (!results[k]?.ok) {
          fail(
            item,
            "register",
            { message: results[k]?.message },
            "บันทึกข้อมูลไฟล์ไม่สำเร็จ"
          );
        }
      });
    } catch (error) {
      group.forEach((item) =>
        fail(item, "register", error, "บันทึกข้อมูลไฟล์ไม่สำเร็จ")
      );
    }
  }

  return {
    registered: items.filter((item) => !item.error).map((item) => item.uploaded),
    failed: items
      .filter((item) => item.error)
      .map((item) => ({
        file: item.file,
        category: item.category,
        fileName: item.file?.name || item.uploaded?.fileName || "",
        stage: item.stage,
        uploaded: item.stage === "register" ? item.uploaded : null,
        message: item.error,
      })),
  };
}
