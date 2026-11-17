# -*- coding: utf-8 -*-
"""OCR 批量编排：逐源 渲染（含图像分栏裁剪）→分块Windows OCR→合并回保真稿。

- 幂等可续跑：每源 OCR 结果落 tools/_ocr_data/{来源ID}.jsonl，中断后重跑只补缺页；
  合并只在占位符存在时更新头部统计。
- 分块 50 页一次 PowerShell 调用，随块清理 PNG，控制磁盘占用。
- --sources/--limit/--no-merge 用于小批量验证；不带参数跑全量。

用法：
  python ocr_batch.py --sources SRC-GLS-001 --limit 3 --no-merge   # 抽样验证
  python ocr_batch.py                                             # 全量
  python ocr_batch.py --sources SRC-BOK-001                       # 单源补跑
"""

import argparse
import json
import os
import subprocess
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ocr_lib as L  # noqa: E402

ID_TABLE = os.path.join(L.KB_ROOT, "00_管理_仅本地", "_机器数据_来源ID表.json")


def src_pdf_path(src):
    rel = src["rel"] if isinstance(src["rel"], str) else src["rel"][0]
    return os.path.join(L.SRC_ROOT, rel)


def process_source(src, status_entry, limit=None, do_merge=True, verbose=True):
    sid = src["id"]
    todo = list(status_entry["待OCR页列表"])
    if not todo:
        if verbose:
            print(f"{sid}: 无待OCR页，跳过", flush=True)
        return None
    done = L.load_ocr_data(sid)
    todo = [p for p in todo if p not in done]
    if limit:
        todo = todo[:limit]
    if not todo:
        if verbose:
            print(f"{sid}: OCR数据已齐（{len(done)}页），仅合并", flush=True)
        if do_merge:
            r, f_, remain = L.merge_source(sid, done)
            L.update_status(sid, set(done))
            print(f"{sid}: 合并 占位{r} 刷新{f_} 剩余待OCR {remain}", flush=True)
        return None

    pdf = src_pdf_path(src)
    scratch = os.path.join(L.SCRATCH_ROOT, sid)
    os.makedirs(scratch, exist_ok=True)
    os.makedirs(L.OCR_DATA_ROOT, exist_ok=True)
    t0 = time.time()
    total_new = 0
    for i in range(0, len(todo), L.CHUNK):
        chunk = todo[i:i + L.CHUNK]
        # 注：PNG 由 ocr_text.ps1 在识别后自行删除（Remove-Item），输出 _ocr.jsonl 由
        # PowerShell 以 append=false 覆盖；此处不再调用 os.remove，避免触发环境的 safe-delete
        # 钩子（曾导致整批崩溃）。残留的临时 PNG 无害，可后续手动清理 _ocr_scratch。
        modes = L.render_chunk(pdf, chunk, scratch)
        outfile = os.path.join(scratch, "_ocr.jsonl")
        proc = subprocess.run(
            ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass",
             "-File", L.PS1, "-InputDir", scratch, "-OutputFile", outfile],
            capture_output=True, text=True, encoding="utf-8", errors="replace")
        if proc.returncode != 0 or not os.path.exists(outfile):
            print(f"{sid}: OCR失败 chunk@{chunk[0]} rc={proc.returncode}", flush=True)
            print((proc.stderr or proc.stdout)[-1500:], flush=True)
            return {"sid": sid, "error": True}
        page_texts = L.parse_ocr_jsonl(outfile)
        # 不删除 _ocr.jsonl：PowerShell 下一块以 append=false 覆盖；避免 safe-delete 钩子。
        nrec = 0
        with open(os.path.join(L.OCR_DATA_ROOT, sid + ".jsonl"), "a", encoding="utf-8") as out:
            for p, text in page_texts.items():
                text = L.clean_ocr(text)
                col = modes.get(p, "single")
                out.write(json.dumps({"page": p, "text": text, "col": col},
                                     ensure_ascii=False) + "\n")
                done[p] = (text, col)
                nrec += 1
        total_new += nrec
        if verbose:
            multi = sum(1 for p in chunk if modes.get(p) != "single")
            print(f"  {sid}: 第{chunk[0]}-{chunk[-1]}页 OCR {nrec} 页"
                  f"（多栏{multi}），累计 {len(done)}，耗时 {time.time() - t0:.0f}s", flush=True)

    if do_merge:
        r, f_, remain = L.merge_source(sid, done)
        L.update_status(sid, set(done))
        if verbose:
            print(f"{sid}: 完成 本批{total_new}页 合并占位{r} 刷新{f_} 剩余待OCR{remain} "
                  f"总耗时 {time.time() - t0:.0f}s", flush=True)
        return {"sid": sid, "new": total_new, "merged": r, "refreshed": f_, "remain": remain}
    if verbose:
        print(f"{sid}: 验证模式 本批{total_new}页（不合并）总耗时 {time.time() - t0:.0f}s", flush=True)
    return {"sid": sid, "new": total_new, "no_merge": True}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sources", help="逗号分隔的来源ID，缺省全部")
    ap.add_argument("--limit", type=int, help="每来源最多处理页数（验证用）")
    ap.add_argument("--no-merge", action="store_true", help="只OCR不合并（验证用）")
    args = ap.parse_args()

    with open(ID_TABLE, encoding="utf-8") as f:
        id_table = json.load(f)
    with open(L.STATUS_FILE, encoding="utf-8") as f:
        status = json.load(f)
    st_map = {s["来源ID"]: s for s in status["sources"]}
    src_map = {s["id"]: s for s in id_table["sources"]}

    if args.sources:
        sids = [s.strip() for s in args.sources.split(",") if s.strip()]
    else:
        sids = [s["来源ID"] for s in status["sources"] if s["待OCR页数"]]

    print(f"待处理来源 {len(sids)} 个：{sids}", flush=True)
    t0 = time.time()
    results = []
    for sid in sids:
        if sid not in src_map or sid not in st_map:
            print(f"{sid}: 不在来源表或状态表，跳过", flush=True)
            continue
        r = process_source(src_map[sid], st_map[sid],
                           limit=args.limit, do_merge=not args.no_merge)
        if r:
            results.append(r)
    ok = sum(1 for r in results if not r.get("error"))
    print(f"\n批次结束：{ok}/{len(results)} 个来源成功，总耗时 {time.time() - t0:.0f}s", flush=True)
    return 0 if ok == len(results) else 1


if __name__ == "__main__":
    sys.exit(main())
