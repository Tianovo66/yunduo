/**
 * 分类树管理 —— 科目 / 章节 / 知识点 的增删改。
 *
 * 题目通过 knowledge_point_id 单点挂载到分类树上（questions 表没有 subject_id / chapter_id），
 * 所以「先建科目 → 建章节 → 建知识点」是出题的前置步骤，没有知识点的题目会变成孤儿题。
 *
 * 删除策略沿用后端：存在下级或已被题目引用时后端返回 4xx + 中文原因，
 * 这里不做本地预判，直接把后端的话透出来（api.ts 已把 message 提到 err.message）。
 */
import { useState, useEffect, useCallback } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { adminService, subjectService } from '@/lib/services';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/hooks/useConfirm';
import type { Subject, Chapter } from '@/lib/types';

export default function AdminTaxonomyPage() {
  const { toast } = useToast();
  const { confirm } = useConfirm();
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [newSubject, setNewSubject] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await subjectService.list();
      setSubjects(list);
      // 首次加载默认把第一个科目展开，避免用户以为是空的
      setExpanded(prev => (prev.size === 0 && list.length > 0 ? new Set([list[0].id]) : prev));
    } catch (err: any) {
      setError(err.message || '加载失败');
    }
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  /** 统一包装：执行 → 提示 → 刷新，避免每个操作重复写 try/catch */
  const run = async (fn: () => Promise<any>, okMsg: string) => {
    setBusy(true);
    try {
      await fn();
      toast(okMsg, 'success');
      await load();
    } catch (err: any) {
      toast(err.message || '操作失败', 'error');
    }
    setBusy(false);
  };

  const toggle = (id: number) => {
    setExpanded(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const addSubject = () => {
    const name = newSubject.trim();
    if (!name) { toast('科目名称不能为空', 'error'); return; }
    void run(async () => {
      await adminService.createSubject({ name });
      setNewSubject('');
    }, `已创建科目「${name}」`);
  };

  const renameNode = async (
    kind: 'subject' | 'chapter' | 'kp',
    id: number,
    current: string,
  ) => {
    const name = window.prompt('新名称', current);
    if (name == null) return;
    const trimmed = name.trim();
    if (!trimmed || trimmed === current) return;
    const api =
      kind === 'subject' ? () => adminService.updateSubject(id, { name: trimmed })
      : kind === 'chapter' ? () => adminService.updateChapter(id, { name: trimmed })
      : () => adminService.updateKnowledgePoint(id, { name: trimmed });
    await run(api, '已重命名');
  };

  const removeNode = async (
    kind: 'subject' | 'chapter' | 'kp',
    id: number,
    name: string,
  ) => {
    const label = kind === 'subject' ? '科目' : kind === 'chapter' ? '章节' : '知识点';
    const okToGo = await confirm({
      title: `删除${label}「${name}」？`,
      description: '若其下仍有子节点或已被题目引用，后端会拒绝删除并说明原因。',
      confirmText: '删除',
    });
    if (!okToGo) return;
    const api =
      kind === 'subject' ? () => adminService.deleteSubject(id)
      : kind === 'chapter' ? () => adminService.deleteChapter(id)
      : () => adminService.deleteKnowledgePoint(id);
    await run(api, `已删除${label}`);
  };

  const addChapter = (subjectId: number, parentId?: number) => {
    const name = window.prompt(parentId ? '子章节名称' : '章节名称', '');
    if (name == null) return;
    const trimmed = name.trim();
    if (!trimmed) return;
    void run(
      () => adminService.createChapter({ subjectId, name: trimmed, parentId: parentId ?? null }),
      `已创建章节「${trimmed}」`
    );
  };

  const addKp = (chapterId: number) => {
    const name = window.prompt('知识点名称', '');
    if (name == null) return;
    const trimmed = name.trim();
    if (!trimmed) return;
    void run(() => adminService.createKnowledgePoint({ chapterId, name: trimmed }), `已创建知识点「${trimmed}」`);
  };

  if (loading) {
    return <div className="p-4 space-y-3">{[1, 2, 3].map(i => <div key={i} className="h-16 bg-line rounded-xl animate-pulse" />)}</div>;
  }
  if (error) {
    return (
      <div className="text-center py-20">
        <p className="text-red-500 mb-4">{error}</p>
        <Button variant="outline" onClick={load}>重试</Button>
      </div>
    );
  }

  return (
    <div className="p-4 space-y-3 pb-10">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold">
          分类树
          <span className="ml-2 text-xs font-normal text-ink/40">{subjects.length} 个科目</span>
        </h2>
      </div>

      {/* 新建科目 */}
      <Card className="rounded-xl">
        <CardContent className="p-3">
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); addSubject(); }}>
            <Input
              value={newSubject}
              onChange={(e) => setNewSubject(e.target.value)}
              placeholder="新科目名称，如：飞行原理"
              maxLength={100}
              className="flex-1"
            />
            <Button type="submit" size="sm" disabled={busy}>新建科目</Button>
          </form>
        </CardContent>
      </Card>

      {subjects.length === 0 ? (
        <div className="text-center py-16">
          <p className="text-ink/40">还没有任何科目</p>
          <p className="text-xs text-ink/30 mt-1">先建科目，再建章节与知识点，题目才有地方挂。</p>
        </div>
      ) : (
        <div className="space-y-2">
          {subjects.map(s => (
            <Card key={s.id} className="rounded-xl">
              <CardContent className="p-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => toggle(s.id)}
                    className="w-5 h-5 flex items-center justify-center text-ink/40 shrink-0"
                    aria-label={expanded.has(s.id) ? '收起' : '展开'}
                  >
                    {expanded.has(s.id) ? '▾' : '▸'}
                  </button>
                  <span className="text-sm font-medium flex-1 truncate">{s.name}</span>
                  <span className="text-[11px] text-ink/30 shrink-0">{(s.chapters || []).length} 章</span>
                  <NodeActions
                    disabled={busy}
                    onAdd={() => addChapter(s.id)}
                    addLabel="+ 章节"
                    onRename={() => renameNode('subject', s.id, s.name)}
                    onDelete={() => removeNode('subject', s.id, s.name)}
                  />
                </div>

                {expanded.has(s.id) && (
                  <div className="mt-2 pl-6 space-y-1.5">
                    {(s.chapters || []).length === 0 ? (
                      <p className="text-xs text-ink/30 py-1">暂无章节</p>
                    ) : (
                      (s.chapters || []).map(ch => (
                        <ChapterNode
                          key={ch.id}
                          chapter={ch}
                          subjectId={s.id}
                          depth={0}
                          busy={busy}
                          onAddChapter={addChapter}
                          onAddKp={addKp}
                          onRename={renameNode}
                          onDelete={removeNode}
                        />
                      ))
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

function ChapterNode({
  chapter, subjectId, depth, busy, onAddChapter, onAddKp, onRename, onDelete,
}: {
  chapter: Chapter;
  subjectId: number;
  depth: number;
  busy: boolean;
  onAddChapter: (subjectId: number, parentId?: number) => void;
  onAddKp: (chapterId: number) => void;
  onRename: (kind: 'subject' | 'chapter' | 'kp', id: number, current: string) => void;
  onDelete: (kind: 'subject' | 'chapter' | 'kp', id: number, name: string) => void;
}) {
  const kps = chapter.knowledgePoints || [];
  const children = chapter.children || [];
  return (
    <div style={{ marginLeft: depth * 12 }}>
      <div className="flex items-center gap-2 py-1">
        <span className="text-ink/25 text-xs shrink-0">└</span>
        <span className="text-sm text-ink/75 flex-1 truncate">{chapter.name}</span>
        <span className="text-[11px] text-ink/30 shrink-0">{kps.length} 点</span>
        <NodeActions
          disabled={busy}
          onAdd={() => onAddKp(chapter.id)}
          addLabel="+ 知识点"
          onAddSecondary={depth < 2 ? () => onAddChapter(subjectId, chapter.id) : undefined}
          addSecondaryLabel="+ 子章"
          onRename={() => onRename('chapter', chapter.id, chapter.name)}
          onDelete={() => onDelete('chapter', chapter.id, chapter.name)}
        />
      </div>

      {kps.length > 0 && (
        <div className="pl-5 space-y-0.5">
          {kps.map(kp => (
            <div key={kp.id} className="flex items-center gap-2 py-0.5">
              <span className="w-1 h-1 rounded-full bg-primary-400 shrink-0" />
              <span className="text-xs text-ink/60 flex-1 truncate">{kp.name}</span>
              <NodeActions
                disabled={busy}
                onRename={() => onRename('kp', kp.id, kp.name)}
                onDelete={() => onDelete('kp', kp.id, kp.name)}
              />
            </div>
          ))}
        </div>
      )}

      {children.map(sub => (
        <ChapterNode
          key={sub.id}
          chapter={sub}
          subjectId={subjectId}
          depth={depth + 1}
          busy={busy}
          onAddChapter={onAddChapter}
          onAddKp={onAddKp}
          onRename={onRename}
          onDelete={onDelete}
        />
      ))}
    </div>
  );
}

function NodeActions({
  disabled, onAdd, addLabel, onAddSecondary, addSecondaryLabel, onRename, onDelete,
}: {
  disabled: boolean;
  onAdd?: () => void;
  addLabel?: string;
  onAddSecondary?: () => void;
  addSecondaryLabel?: string;
  onRename: () => void;
  onDelete: () => void;
}) {
  const cls = 'text-[11px] px-1.5 py-0.5 rounded hover:bg-mist text-ink/45 hover:text-ink/80 disabled:opacity-40 shrink-0';
  return (
    <div className="flex items-center gap-0.5 shrink-0">
      {onAdd && <button type="button" className={cls} onClick={onAdd} disabled={disabled}>{addLabel}</button>}
      {onAddSecondary && (
        <button type="button" className={cls} onClick={onAddSecondary} disabled={disabled}>{addSecondaryLabel}</button>
      )}
      <button type="button" className={cls} onClick={onRename} disabled={disabled}>重命名</button>
      <button
        type="button"
        className={`${cls} hover:text-red-500 hover:bg-red-50`}
        onClick={onDelete}
        disabled={disabled}
      >
        删除
      </button>
    </div>
  );
}
