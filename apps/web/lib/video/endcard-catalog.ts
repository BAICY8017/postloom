// 内置封底目录。开源版不附带任何成品封底：封底上会印名称和联系方式，只能是各工作区自己的。
// 运营在「品牌设置」上传默认封底，或从素材库选一张图；这里留空，接口和选项保持不变。
// 要随部署附带一组通用封底时，把图片放进 assets/endcards/<id>.jpg 与 <id>-thumb.jpg，再在下面登记。
type Endcard = { id: string; title: string; description: string }
const ENDCARDS: readonly Endcard[] = []
export function endcardCatalog(_tenantId: string) {
  return ENDCARDS.map(item => ({ ...item, url: `/api/video-endcards?id=${item.id}`, thumbnail_url: `/api/video-endcards?id=${item.id}&thumbnail=1` }))
}
export function endcardPreset(tenantId: string, id: string) {
  return endcardCatalog(tenantId).find(item => item.id === id)
}
