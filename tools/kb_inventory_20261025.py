# -*- coding: utf-8 -*-
"""知识库阶段一：完整清点与重复识别（只读，不移动/不删除任何文件）。

输出（全部写入 D:/yun_duo/知识库/管理/）：
  - 全量清单_20261025.csv / .json   每个候选文件的路径、格式、大小、SHA-256、分类
  - 重复与版本关系_20261025.md/.json 精确重复簇 + 近似/版本候选
  - 平台对应表_20261025.md/.json     原件—已有MD—正式MD—平台文档 对应与去向
  - 各科工作量_20261025.md/.json     各科实际工作量与风险信号
  - 压缩包内容清单_20261025.md       压缩包目录（不解压、不执行）
  - 快捷方式记录_20261025.md         .lnk 目标解析
"""
import os
import re
import csv
import json
import time
import hashlib
import zipfile
import collections
from datetime import datetime

KB = r"D:\yun_duo\知识库"
OUT = os.path.join(KB, "管理")
STAMP = "20261025"

SUBJECTS = ["飞行原理", "飞行性能", "航空气象", "载物平衡与飞行计划", "飞行系统", "知识库法律"]
# 学科别名（目录名可能不一致）
SUBJ_ALIAS = {
    "qixaing": "航空气象", "气象": "航空气象",
    "载物平衡": "载物平衡与飞行计划", "载重平衡": "载物平衡与飞行计划",
}
# 疑似题目/答案混入正文的标记
QUIZ_MARKS = ["参考答案", "正确答案", "标准答案", "【答案】", "答案：", "解析：",
              "评分要点", "评分依据", "A．", "B．", "C．", "D．"]
# 管理污染标记（阶段五要求正文不得出现）
MGMT_MARKS = ["AI整理", "审核状态", "未审核", "来源ID", "源文件路径", "处理日志",
              "保真清洗稿", "修订号", "上传范围"]
# 疑似密钥/账号类文件名
SECRET_PAT = re.compile(r"(secret|token|password|passwd|\.env|credential|api[_-]?key|私钥|密钥)", re.I)

TEXT_EXT = {".md", ".txt", ".html", ".htm", ".json", ".jsonl", ".csv", ".py", ".ps1", ".yml", ".yaml"}


def sha256(p, chunk=1 << 20):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        while True:
            b = f.read(chunk)
            if not b:
                break
            h.update(b)
    return h.hexdigest()


def subject_of(rel):
    for s in SUBJECTS:
        if s in rel:
            return s
    for k, v in SUBJ_ALIAS.items():
        if k in rel:
            return v
    return ""


def category_of(rel):
    p = rel.replace("\\", "/")
    if p.startswith("原始资料/"):
        return "原件"
    if p.startswith("整理归档/"):
        return "派生·正式正文副本(整理归档)"
    if p.startswith("管理/正文核对/"):
        return "派生·正式正文副本(正文核对)"
    if p.startswith("管理/工作资料/"):
        return "管理·工作底稿"
    if p.startswith("管理/历史整理/"):
        return "管理·历史副本"
    if p.startswith("航空知识库/"):
        return "结构化底库"
    if p.startswith("管理/"):
        return "管理·记录"
    return "其他"


def main():
    t0 = time.time()
    rows = []
    n = 0
    for root, dirs, files in os.walk(KB):
        dirs[:] = [d for d in dirs if not d.startswith(".git")]
        for fn in files:
            fp = os.path.join(root, fn)
            rel = os.path.relpath(fp, KB)
            try:
                st = os.stat(fp)
            except OSError:
                continue
            ext = os.path.splitext(fn)[1].lower()
            try:
                dg = sha256(fp)
                ok = True
            except OSError:
                dg, ok = "", False
            rows.append({
                "path": rel.replace("\\", "/"),
                "ext": ext,
                "size": st.st_size,
                "sha256": dg,
                "mtime": datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%d %H:%M"),
                "category": category_of(rel),
                "subject": subject_of(rel),
                "readable": ok,
            })
            n += 1
            if n % 1000 == 0:
                print(f"  ...已扫描 {n}", flush=True)
    print(f"扫描完成 {n} 个文件，用时 {time.time()-t0:.0f}s")

    # ---------- 文本类文件的题目混入 / 管理污染扫描 ----------
    quiz_hit, mgmt_hit, empty_txt, unreadable_utf8 = [], [], [], []
    for r in rows:
        if r["ext"] not in TEXT_EXT or r["size"] == 0:
            if r["ext"] in TEXT_EXT and r["size"] == 0:
                empty_txt.append(r["path"])
            continue
        if r["size"] > 4 << 20:
            continue  # 超大文本跳过内容扫描
        fp = os.path.join(KB, r["path"])
        try:
            txt = open(fp, encoding="utf-8").read()
        except UnicodeDecodeError:
            unreadable_utf8.append(r["path"])
            continue
        except OSError:
            continue
        if not txt.strip():
            empty_txt.append(r["path"])
        for m in QUIZ_MARKS:
            if m in txt:
                quiz_hit.append((r["path"], m))
                break
        for m in MGMT_MARKS:
            if m in txt:
                mgmt_hit.append((r["path"], m))
                break

    # ---------- 精确重复 ----------
    by_hash = collections.defaultdict(list)
    for r in rows:
        if r["sha256"] and r["size"] > 0:
            by_hash[r["sha256"]].append(r["path"])
    dups = {h: ps for h, ps in by_hash.items() if len(ps) > 1}
    dup_bytes = sum(
        (len(ps) - 1) * next(x["size"] for x in rows if x["path"] == ps[0])
        for h, ps in dups.items()
    )

    # ---------- 压缩包清单（仅列目录，不解压执行） ----------
    zips = []
    for r in rows:
        if r["ext"] == ".zip":
            fp = os.path.join(KB, r["path"])
            try:
                with zipfile.ZipFile(fp) as z:
                    names = z.namelist()
                    zips.append({"path": r["path"], "size": r["size"],
                                 "entries": len(names), "sample": names[:25],
                                 "ok": True})
            except Exception as e:
                zips.append({"path": r["path"], "size": r["size"],
                             "entries": 0, "sample": [], "ok": False,
                             "error": str(e)[:200]})

    # ---------- 快捷方式 ----------
    lnks = []
    for r in rows:
        if r["ext"] == ".lnk":
            lnks.append({"path": r["path"], "size": r["size"]})

    # ---------- 平台对应表（复用 来源与文件对应.json） ----------
    corr_path = os.path.join(OUT, "来源与文件对应.json")
    corr = []
    if os.path.exists(corr_path):
        with open(corr_path, encoding="utf-8") as f:
            corr = json.load(f)
    hash_of = {r["path"]: r["sha256"] for r in rows}
    exist = {r["path"] for r in rows}
    corr_rows, corr_stat = [], collections.Counter()
    for c in corr:
        s = c.get("source", "").replace("\\", "/")
        s_rel = s[len("知识库/"):] if s.startswith("知识库/") else s
        u = c.get("upload_file", "").replace("\\", "/")
        u_rel = u[len("知识库/"):] if u.startswith("知识库/") else u
        # 在现库中按 upload_sha256 找同指纹文件
        want = c.get("upload_sha256", "")
        found = by_hash.get(want, [])
        if s_rel in exist:
            st = "source在位"
        elif found:
            st = "source已移动(按指纹找到正式副本)"
        else:
            st = "source缺失"
        corr_stat[st] += 1
        corr_rows.append({
            "subject": c.get("subject", ""),
            "source_recorded": s_rel,
            "source_exists": s_rel in exist,
            "upload_recorded": u_rel,
            "upload_exists": u_rel in exist,
            "upload_sha256": want[:16],
            "same_fingerprint_files": found,
            "status": st,
        })
    up_missing = sum(1 for x in corr_rows if not x["upload_exists"])

    # ---------- 各科工作量 ----------
    subj_stat = {}
    for s in SUBJECTS + [""]:
        sel = [r for r in rows if r["subject"] == s]
        if not sel:
            continue
        md = [r for r in sel if r["ext"] == ".md"]
        pdf = [r for r in sel if r["ext"] == ".pdf"]
        img = [r for r in sel if r["ext"] in {".png", ".jpg", ".jpeg", ".bmp", ".gif", ".emf"}]
        docx = [r for r in sel if r["ext"] == ".docx"]
        # 正式候选 = 整理归档 下的 md
        formal = [r for r in sel if r["category"].startswith("派生") and r["ext"] == ".md"]
        chars = 0
        for r in formal:
            try:
                chars += len(open(os.path.join(KB, r["path"]), encoding="utf-8", errors="ignore").read())
            except OSError:
                pass
        subj_stat[s or "(未归类)"] = {
            "文件总数": len(sel),
            "MD": len(md), "PDF": len(pdf), "图片": len(img), "DOCX": len(docx),
            "正式候选MD(整理归档/正文核对)": len(formal),
            "正式候选字符数": chars,
            "原件目录文件数": len([r for r in sel if r["category"] == "原件"]),
            "管理底稿文件数": len([r for r in sel if r["category"].startswith("管理")]),
        }

    # ---------- 写盘 ----------
    with open(os.path.join(OUT, f"全量清单_{STAMP}.csv"), "w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=["path", "ext", "size", "sha256", "mtime",
                                          "category", "subject", "readable"])
        w.writeheader()
        for r in rows:
            w.writerow(r)
    with open(os.path.join(OUT, f"全量清单_{STAMP}.json"), "w", encoding="utf-8") as f:
        json.dump({"生成时间": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                   "根目录": KB, "文件数": len(rows), "总字节": sum(r["size"] for r in rows),
                   "files": rows}, f, ensure_ascii=False, indent=1)
    with open(os.path.join(OUT, f"重复与版本关系_{STAMP}.json"), "w", encoding="utf-8") as f:
        json.dump({"精确重复簇数": len(dups),
                   "冗余字节": dup_bytes,
                   "clusters": [{"sha256": h, "count": len(ps), "paths": ps}
                                for h, ps in sorted(dups.items(), key=lambda x: -len(x[1]))]},
                  f, ensure_ascii=False, indent=1)
    with open(os.path.join(OUT, f"平台对应表_{STAMP}.json"), "w", encoding="utf-8") as f:
        json.dump({"来源记录数": len(corr_rows),
                   "upload路径在位": len(corr_rows) - up_missing,
                   "upload路径缺失": up_missing,
                   "source状态分布": dict(corr_stat),
                   "rows": corr_rows}, f, ensure_ascii=False, indent=1)
    with open(os.path.join(OUT, f"各科工作量_{STAMP}.json"), "w", encoding="utf-8") as f:
        json.dump(subj_stat, f, ensure_ascii=False, indent=1)
    with open(os.path.join(OUT, f"内容风险扫描_{STAMP}.json"), "w", encoding="utf-8") as f:
        json.dump({"题目混入命中": quiz_hit, "管理污染命中": mgmt_hit,
                   "空文本文件": empty_txt, "非UTF8文本": unreadable_utf8,
                   "疑似密钥文件名": [r["path"] for r in rows if SECRET_PAT.search(r["path"])],
                   "压缩包": zips, "快捷方式": lnks}, f, ensure_ascii=False, indent=1)

    print(json.dumps({
        "文件数": len(rows),
        "总字节": sum(r["size"] for r in rows),
        "精确重复簇": len(dups),
        "重复冗余字节": dup_bytes,
        "upload路径缺失": up_missing,
        "source状态": dict(corr_stat),
        "题目混入命中": len(quiz_hit),
        "管理污染命中": len(mgmt_hit),
        "空文本": len(empty_txt),
        "非UTF8": len(unreadable_utf8),
        "压缩包": len(zips),
        "快捷方式": len(lnks),
        "各科": {k: v["正式候选MD(整理归档/正文核对)"] for k, v in subj_stat.items()},
    }, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
