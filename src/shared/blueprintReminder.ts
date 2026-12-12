import { BlueprintReminder, ContractBlueprintDrop } from './types';

// 藍圖掉落提醒（第二期）：web 回傳合約→歷史掉落藍圖對照（含是否已取得），
// mfd 接取合約時查未取得者，只顯示一行摘要＋語音 cue，明細留在 web。
// 對照來源為 web 依 Game.log 歷史掉落推斷（droppedByContract），
// 無歷史掉落紀錄的合約不提醒、不編造掉落池。

export function findBlueprintReminder(
  drops: ContractBlueprintDrop[] | null | undefined,
  contractName: string | null | undefined,
  now = Date.now(),
): BlueprintReminder | null {
  const name = contractName?.trim();
  if (!name || !drops?.length) return null;
  const entry = drops.find((d) => d.contract.trim().toLowerCase() === name.toLowerCase());
  if (!entry) return null;
  const missing = entry.blueprints.filter((b) => !b.found).map((b) => b.name);
  if (!missing.length) return null;
  return {
    contract: entry.contract,
    missingCount: missing.length,
    missingNames: missing.slice(0, 3),
    at: now,
  };
}
