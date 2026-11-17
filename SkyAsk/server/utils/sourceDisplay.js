// Keep storage paths and retrieval locations out of student-facing citations.
function sourceDisplayName(source) {
  const raw=typeof source==='string'?source:source?.file||'';
  const name=raw.split(/[\\/]/).pop().replace(/\.(?:md|pdf|docx?)$/i,'').replace(/^\d{1,3}[-_\s]+/,'').replace(/^KP[^_]*_/i,'').trim();
  return name?(name.startsWith('《')?name:`《${name}》`):'';
}
const sourceDisplayNames=sources=>[...new Set((sources||[]).map(sourceDisplayName).filter(Boolean))];
module.exports={sourceDisplayName,sourceDisplayNames};
