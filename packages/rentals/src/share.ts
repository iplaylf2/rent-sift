export const shareFormat = { format: "rent-sift", version: 1 } as const;

export function checkShareSize(bytes: number) {
  if (bytes > 10 * 1024 * 1024) throw new Error("房源文件不能超过 10 MB，请分批导出。");
}
