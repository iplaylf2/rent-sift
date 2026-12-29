import { Plus, Trash2 } from "@lucide/solid";
import type { Filters, Preferences } from "@rent-sift/rentals";
import { createSignal, For } from "solid-js";

import { call, errorText } from "./client.ts";
import { Dialog } from "./Dialogs.tsx";

type Trip = NonNullable<Preferences["publicTransit"]>[number];

function readPreferences(form: HTMLFormElement): Preferences {
  const data = new FormData(form);
  function text(key: string) {
    const input = data.get(key);
    return typeof input === "string" ? input.trim() : "";
  }
  const filters: Filters = {};
  for (const key of ["city", "keyword"] as const) {
    if (text(key)) filters[key] = text(key);
  }
  for (const key of ["minRent", "maxRent", "bedrooms"] as const) {
    if (text(key)) filters[key] = Number(text(key));
  }
  const rentalType = text("rentalType");
  if (rentalType === "整租" || rentalType === "合租") filters.rentalType = rentalType;
  if (
    filters.minRent !== undefined &&
    filters.maxRent !== undefined &&
    filters.minRent > filters.maxRent
  )
    throw new Error("月租下限不能高于上限。");

  const value: Preferences = { filters };
  for (const [index, destination] of data.getAll("destination").entries()) {
    const trip: Trip = { destination: typeof destination === "string" ? destination.trim() : "" };
    if (!trip.destination) throw new Error("请填写通勤目的地，或移除这条通勤要求。");
    for (const key of ["priority", "maxMinutes", "maxTransfers"] as const) {
      const number = data.getAll(key)[index];
      if (number) trip[key] = Number(number);
    }
    if (value.publicTransit) value.publicTransit.push(trip);
    else value.publicTransit = [trip];
  }
  if (text("notes")) value.notes = text("notes");
  if (!Object.keys(filters).length && !value.publicTransit && !value.notes)
    throw new Error("请填写至少一项偏好。要移除已有偏好，请选择「清空偏好」。");
  return value;
}

export function PreferenceEditor(props: {
  preferences: Preferences | null;
  onClose: () => void;
  refresh: () => void;
}) {
  const expected = props.preferences;
  const filters = expected?.filters;
  const [trips, setTrips] = createSignal<Trip[]>(expected?.publicTransit ?? []);
  const [error, setError] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [confirm, setConfirm] = createSignal(false);

  async function save(form: HTMLFormElement | null) {
    if (!form && !confirm()) {
      setConfirm(true);
      setError("");
      return;
    }
    try {
      const value = form ? readPreferences(form) : null;
      setBusy(true);
      await call("setPreferences", { value, expected });
      props.onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
      props.refresh();
    }
  }

  return (
    <Dialog title="找房偏好" onClose={props.onClose}>
      <form
        class="editor"
        onInput={() => setConfirm(false)}
        onSubmit={(e) => {
          e.preventDefault();
          void save(e.currentTarget);
        }}
      >
        <p>保存到本机，采集和 Agent 分析时默认使用。留空表示不限。</p>
        <div class="fields">
          <label>
            城市
            <input name="city" value={filters?.city ?? ""} placeholder="如北京，省略「市」" />
          </label>
          <label>
            出租方式
            <select name="rentalType" value={filters?.rentalType ?? ""}>
              <option value="">不限</option>
              <option>整租</option>
              <option>合租</option>
            </select>
          </label>
          <label>
            月租下限（元）
            <input name="minRent" type="number" min="0" step="any" value={filters?.minRent ?? ""} />
          </label>
          <label>
            月租上限（元）
            <input
              name="maxRent"
              type="number"
              min="0.01"
              step="any"
              value={filters?.maxRent ?? ""}
            />
          </label>
          <label>
            居室数
            <input name="bedrooms" type="number" min="1" value={filters?.bedrooms ?? ""} />
          </label>
          <label>
            关键词
            <input name="keyword" value={filters?.keyword ?? ""} placeholder="标题或描述中的文字" />
          </label>
        </div>
        <div class="spread">
          <strong>
            公共交通 <span>仅供参考，优先级 1 最高</span>
          </strong>
          <button type="button" onClick={() => setTrips([...trips(), { destination: "" }])}>
            <Plus />
            添加目的地
          </button>
        </div>
        <For each={trips()}>
          {(trip) => (
            <div class="trip-fields">
              <label>
                目的地
                <input name="destination" required value={trip.destination} />
              </label>
              <label>
                分钟上限
                <input name="maxMinutes" type="number" min="1" value={trip.maxMinutes ?? ""} />
              </label>
              <label>
                换乘上限
                <input name="maxTransfers" type="number" min="0" value={trip.maxTransfers ?? ""} />
              </label>
              <label>
                优先级
                <input name="priority" type="number" min="1" value={trip.priority ?? ""} />
              </label>
              <button
                type="button"
                class="icon danger"
                aria-label="移除目的地"
                onClick={() => setTrips(trips().filter((item) => item !== trip))}
              >
                <Trash2 />
              </button>
            </div>
          )}
        </For>
        <label>
          备注
          <textarea
            name="notes"
            rows="2"
            value={expected?.notes ?? ""}
            placeholder="仅供参考，请勿填写登录信息"
          />
        </label>
        {error() && <p role="alert">{error()}</p>}
        <div class="actions">
          <button
            type="button"
            disabled={!expected || busy()}
            class="danger"
            onClick={() => void save(null)}
          >
            {confirm() ? "确认清空全部偏好" : "清空偏好"}
          </button>
          <button type="submit" class="primary" disabled={busy()}>
            保存偏好
          </button>
        </div>
      </form>
    </Dialog>
  );
}
