const drop = document.getElementById("drop");
const fileInput = document.getElementById("file");
const statusEl = document.getElementById("status");
const listEl = document.getElementById("list");

const DATE_COL_CANDIDATES = ["날짜","일자","date","statdt","stat_dt","ymd","day"];

function setStatus(msg, cls="") {
  statusEl.className = `status small mono ${cls}`.trim();
  statusEl.textContent = msg || "";
}

function extractDateFromFilename(name) {
  // YYYY-MM-DD / YYYY_MM_DD / YYYY.MM.DD
  let m = name.match(/(20\d{2})[-_.](\d{2})[-_.](\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;

  // YYYYMMDD
  m = name.match(/(20\d{2})(\d{2})(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;

  return null;
}

function normalizeDate(v) {
  if (v == null) return null;
  const s = String(v).trim();
  if (!s) return null;

  // YYYY-MM-DD or YYYY/MM/DD
  let m = s.match(/^(20\d{2})[-/\.](\d{1,2})[-/\.](\d{1,2})$/);
  if (m) {
    const yyyy = m[1];
    const mm = String(parseInt(m[2], 10)).padStart(2,"0");
    const dd = String(parseInt(m[3], 10)).padStart(2,"0");
    return `${yyyy}-${mm}-${dd}`;
  }

  // YYYYMMDD
  m = s.match(/^(20\d{2})(\d{2})(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;

  return null;
}

function looksLikeHeader(row) {
  // 문자열이 숫자보다 많으면 헤더로 판단(대충)
  let str = 0, num = 0;
  row.forEach(v => {
    const t = String(v ?? "").trim();
    if (!t) return;
    if (/^-?\d+(\.\d+)?$/.test(t)) num++;
    else str++;
  });
  return str >= num;
}

function findDateColIndex(headers) {
  const lower = headers.map(h => String(h ?? "").trim().toLowerCase());
  // 완전 일치
  for (const cand of DATE_COL_CANDIDATES) {
    const c = cand.toLowerCase();
    const idx = lower.indexOf(c);
    if (idx >= 0) return idx;
  }
  // 부분 일치
  for (let i=0;i<lower.length;i++){
    const h = lower[i];
    if (DATE_COL_CANDIDATES.some(c => h.includes(c.toLowerCase()))) return i;
  }
  return null;
}

function safeCell(v) {
  // 붙여넣기 TSV 깨짐 방지(탭/개행 제거)
  return String(v ?? "").replace(/\t/g," ").replace(/\r?\n/g," ");
}

function toTSV(headers, rows) {
  const lines = [];
  lines.push(headers.map(safeCell).join("\t"));
  rows.forEach(r => lines.push(r.map(safeCell).join("\t")));
  return lines.join("\n");
}

async function copyToClipboard(text) {
  // modern
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return true;
  }
  // fallback
  const ta = document.createElement("textarea");
  ta.value = text;
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand("copy");
  document.body.removeChild(ta);
  return ok;
}

function renderGroups(groups) {
  listEl.innerHTML = "";
  const dates = Object.keys(groups).sort();

  dates.forEach(date => {
    const { headers, rows } = groups[date];
    const el = document.createElement("div");
    el.className = "item";
    el.innerHTML = `
      <div>
        <div style="font-weight:800;">${date}</div>
        <div class="small">rows: <span class="mono">${rows.length}</span> · cols: <span class="mono">${headers.length}</span></div>
      </div>
      <div class="row">
        <span class="badge mono">TSV</span>
        <button data-date="${date}">복사</button>
        <button data-dl="${date}">다운로드</button>
      </div>
    `;
    listEl.appendChild(el);
  });

  listEl.querySelectorAll("button[data-date]").forEach(btn => {
    btn.addEventListener("click", async () => {
      const date = btn.getAttribute("data-date");
      const { headers, rows } = groups[date];
      const text = toTSV(headers, rows);
      try {
        await copyToClipboard(text);
        setStatus(`✅ 클립보드 복사 완료: ${date} (rows: ${rows.length})\n구글시트에서 Ctrl+V 하세요.`, "ok");
      } catch (e) {
        setStatus(`복사 실패: ${e}`, "danger");
      }
    });
  });

  listEl.querySelectorAll("button[data-dl]").forEach(btn => {
    btn.addEventListener("click", () => {
      const date = btn.getAttribute("data-dl");
      const { headers, rows } = groups[date];
      const text = toTSV(headers, rows);
      const blob = new Blob([text], { type: "text/tab-separated-values;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `naver_report_${date}.tsv`;
      a.click();
      URL.revokeObjectURL(a.href);
    });
  });
}

function handleFile(file) {
  setStatus(`읽는 중: ${file.name}`, "");
  listEl.innerHTML = "";

  const fileDate = extractDateFromFilename(file.name);

  Papa.parse(file, {
    skipEmptyLines: true,
    dynamicTyping: false,
    complete: (res) => {
      let data = res.data || [];
      if (!data.length) {
        setStatus("데이터가 비어있어요.", "danger");
        return;
      }

      // 행 길이 정규화
      const width = Math.max(...data.map(r => r.length));
      data = data.map(r => (r.length < width ? r.concat(Array(width - r.length).fill("")) : r.slice(0, width)));

      const first = data[0];
      const hasHeader = looksLikeHeader(first);
      const headers = hasHeader ? first : Array.from({length: width}, (_,i)=>`col_${i+1}`);
      const rows = hasHeader ? data.slice(1) : data;

      const dateColIdx = hasHeader ? findDateColIndex(headers) : null;

      // 그룹핑
      const groups = {};
      function ensure(date) {
        if (!groups[date]) groups[date] = { headers, rows: [] };
        return groups[date];
      }

      rows.forEach(r => {
        let d = fileDate;

        if (!d && dateColIdx != null && dateColIdx < r.length) {
          d = normalizeDate(r[dateColIdx]);
        }
        if (!d) d = "unknown";

        ensure(d).rows.push(r);
      });

      const dates = Object.keys(groups).sort();
      setStatus(
        `✅ 파싱 완료\n파일: ${file.name}\n날짜 그룹: ${dates.join(", ")}\n` +
        `팁: '복사' 누르고 구글시트에서 Ctrl+V`,
        "ok"
      );
      renderGroups(groups);
    },
    error: (err) => {
      setStatus(`파싱 에러: ${err}`, "danger");
    }
  });
}

// DnD events
drop.addEventListener("dragover", (e) => {
  e.preventDefault();
  drop.classList.add("dragover");
});
drop.addEventListener("dragleave", () => drop.classList.remove("dragover"));
drop.addEventListener("drop", (e) => {
  e.preventDefault();
  drop.classList.remove("dragover");
  const file = e.dataTransfer.files?.[0];
  if (file) handleFile(file);
});

fileInput.addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (file) handleFile(file);
});
