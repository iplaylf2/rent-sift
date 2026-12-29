import { Catalog } from "@rent-sift/catalog";
import { platforms } from "@rent-sift/platforms";
import type { Listing } from "@rent-sift/rentals";

export function createDemo() {
  const demo = new Catalog(":memory:");
  const areas = [
    "西湖 · 文新",
    "拱墅 · 申花",
    "滨江 · 长河",
    "上城 · 南星",
    "余杭 · 未来科技城",
    "拱墅 · 大关",
  ];
  const names = [
    "晴川里",
    "春和小筑",
    "云杉公寓",
    "清晖园",
    "月影庭",
    "锦庭里",
    "棠溪苑",
    "望江新村",
    "翠庭花园",
    "江南公馆",
    "景云府",
    "湖畔家园",
  ];
  const prices = [
    3800, 4600, 2200, 5200, 3500, 4100, 6500, 3300, 4200, 3900, 3100, 4900, 2500, 4700, 3300, 3700,
    4450, 6200, 3800, 5100, 2350, 4850, 3550, 3200, 4100, 2850, 4500, 3450, 4800, 5000, 4000, 4150,
    5550, 3200, 2900, 3750,
  ];
  const now = Date.now();
  prices.forEach((rent, i) => {
    const shared = rent < 3000;
    const bedrooms = shared ? null : rent >= 5000 ? 3 : rent >= 3800 ? 2 : 1;
    const layout = bedrooms === null ? "主卧" : `${bedrooms}室${bedrooms === 3 ? 2 : 1}厅`;
    const rentalType = shared ? "合租" : "整租";
    const item: Listing = {
      rentalType,
      bedrooms,
      city: "杭州",
      platform: platforms[(i + Math.floor(i / 4) + 1) % platforms.length]!.id,
      url: `https://hz.example.invalid/${i}`,
      title: `${rentalType} · ${names[i % names.length]} ${layout}`,
      details: `${areas[i % areas.length]} · ${shared ? 16 + (i % 6) : Math.round(rent / 65)}㎡ · ${i % 2 ? "南北" : "朝南"} · ${i % 3 ? "中楼层" : "高楼层"}`,
      monthlyRent: rent,
    };
    const seen = now - (5 + i * 42) * 60000;
    if (i % 3 === 0 || i % 5 === 2) {
      demo.save([{ ...item, monthlyRent: rent + 300 }], seen - 14 * 86400000);
      demo.save([{ ...item, monthlyRent: rent + (i % 3 === 0 ? 200 : -100) }], seen - 7 * 86400000);
    }
    demo.save([item], seen);
    if (i % 4 === 1) demo.star(item.url, true);
  });
  const picks = demo.search({ rentalType: "整租", bedrooms: 2, order: "low" }).items.slice(0, 3);
  demo.publish({
    title: "杭州整租两居 · 月租与通勤对比",
    summary: "先比较这三套月租较低的两居。看房前可以先确认起租时间，再估算工作日的门到门通勤。",
    caveat: "示例房源均为合成数据。挂牌月租不包含物业费和通勤费用。",
    candidates: picks.map((item) => ({
      url: item.url,
      reason: item.details,
      caution: "确认入住日期和到地铁站的实际步行时间。",
    })),
  });
  return demo;
}
