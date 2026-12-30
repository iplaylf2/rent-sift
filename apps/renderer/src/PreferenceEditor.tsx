import { Plus, Trash2 } from "@lucide/solid";
import type { Filters, Preferences } from "@rent-sift/rentals";
import { rentalTypes } from "@rent-sift/rentals/text";
import { createSignal, For } from "solid-js";

import { call, errorText } from "./client.ts";
import { Dialog } from "./Dialogs.tsx";

type Trip = NonNullable<Preferences["publicTransit"]>[number];

function text(value: FormDataEntryValue | null) {
  return typeof value === "string" ? value.trim() : "";
}

function readPreferences(form: HTMLFormElement): Preferences {
  const data = new FormData(form);
  const filters: Filters = {};
  for (const key of ["city", "keyword"] as const) {
    const input = text(data.get(key));
    if (input) filters[key] = input;
  }
  for (const key of ["minRent", "maxRent", "bedrooms"] as const) {
    const number = data.get(key);
    if (number) filters[key] = Number(number);
  }
  const selected = data.get("rentalType");
  const rentalType = rentalTypes.find((option) => option === selected);
  if (rentalType) filters.rentalType = rentalType;

  const value: Preferences = { filters };
  for (const [index, destination] of data.getAll("destination").entries()) {
    const trip: Trip = { destination: text(destination) };
    for (const key of ["priority", "maxMinutes", "maxTransfers"] as const) {
      const number = data.getAll(key)[index];
      if (number) trip[key] = Number(number);
    }
    if (value.publicTransit) value.publicTransit.push(trip);
    else value.publicTransit = [trip];
  }
  const notes = text(data.get("notes"));
  if (notes) value.notes = notes;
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
        <p>采集和分析默认使用以下条件，留空不限。月租按挂牌价筛选，不含服务费和中介费。</p>
        <div class="fields">
          <label>
            城市
            <input name="city" defaultValue={filters?.city} placeholder="如北京，省略「市」" />
          </label>
          <label>
            出租方式
            <select name="rentalType">
              <option value="">不限</option>
              <For each={rentalTypes}>
                {(option) => (
                  <option defaultSelected={filters?.rentalType === option}>{option}</option>
                )}
              </For>
            </select>
          </label>
          <label>
            月租下限（元）
            <input
              name="minRent"
              type="number"
              min="0"
              step="any"
              defaultValue={filters?.minRent}
            />
          </label>
          <label>
            月租上限（元）
            <input
              name="maxRent"
              type="number"
              min="0.01"
              step="any"
              defaultValue={filters?.maxRent}
            />
          </label>
          <label>
            居室数
            <input name="bedrooms" type="number" min="1" defaultValue={filters?.bedrooms} />
          </label>
          <label>
            关键词
            <input
              name="keyword"
              defaultValue={filters?.keyword}
              placeholder="标题或描述中的文字"
            />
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
                <input name="destination" required defaultValue={trip.destination} />
              </label>
              <label>
                分钟上限
                <input name="maxMinutes" type="number" min="1" defaultValue={trip.maxMinutes} />
              </label>
              <label>
                换乘上限
                <input name="maxTransfers" type="number" min="0" defaultValue={trip.maxTransfers} />
              </label>
              <label>
                优先级
                <input name="priority" type="number" min="1" defaultValue={trip.priority} />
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
            defaultValue={expected?.notes}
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
