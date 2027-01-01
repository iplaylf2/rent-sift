export const shareFormat = { format: "rent-sift", version: 1 } as const;

const maxMiB = 10;
export function checkShareSize(bytes: number) {
  if (bytes > maxMiB * 1024 * 1024) throw new Error(`房源文件超过 ${maxMiB} MiB，请分批导出。`);
}
