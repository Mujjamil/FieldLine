import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { staleMs, type Device } from "@field/shared";
import { MapView } from "./Map";
import "./style.css";
import appIcon from "../../mobile/assets/fieldline-icon.png";
const base = import.meta.env.VITE_API_URL || "http://localhost:3000";
async function api(path: string, token: string, body?: unknown) {
  const r = await fetch(base + path, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  const data = await r.json();
  if (!r.ok) throw Error(data.message);
  return data;
}
function sharingLabel(device: Device) {
  if (device.state === "active" && !device.current_session) {
    return "Waiting for first location";
  }
  return device.state;
}

function App() {
  const [token, auth] = useState(""),
    [account, setAccount] = useState(""),
    [devices, setDevices] = useState<Device[]>([]),
    [selected, select] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const visibleDevices = devices.filter(device =>
    (device.name + " " + device.id).toLowerCase().includes(search.trim().toLowerCase()) &&
    (!statusFilter || sharingLabel(device) === statusFilter));
  const [error, fail] = useState(""),
    [pollError, setPollError] = useState(""),
    [invite, showInvite] = useState(false),
    [code, setCode] = useState(""),
    [now, tick] = useState(Date.now);
  useEffect(() => {
    if (!token) return;
    let gone = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const rows: Device[] = await api("/devices", token);
        if (!gone) {
          setDevices(rows);
          setPollError("");
          select((s) =>
            rows.some((d) => d.id === s) ? s : (rows[0]?.id ?? ""),
          );
        }
      } catch (e) {
        if (!gone) setPollError(String(e));
      } finally {
        if (!gone) timer = setTimeout(poll, 5000);
      }
    }
    void poll();
    const clock = setInterval(() => tick(Date.now()), 1000);
    return () => {
      gone = true;
      clearTimeout(timer);
      clearInterval(clock);
    };
  }, [token]);
  const d = devices.find((x) => x.id === selected);
  const age = d?.measured
    ? Math.max(0, Math.floor((now - Date.parse(d.measured)) / 1000))
    : null;
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    fail("");
    const data = new FormData(e.currentTarget);
    try {
      if (token) {
        setCode(
          (await api("/invitations", token, { email: data.get("email") })).code,
        );
      } else {
        const r = await api("/login", "", Object.fromEntries(data));
        if (r.role !== "admin") throw Error("Use an administrator account.");
        setAccount(String(data.get("email")));
        auth(r.token);
      }
    } catch (e) {
      fail(String(e));
    }
  }
  const brand = (
    <div className="brand">
      <img src={appIcon} alt="" /> Fieldline
    </div>
  );
  if (!token)
    return (
      <main className="signin">
        {brand}
        <form onSubmit={submit}>
          <h1>Admin sign-in</h1>
          <label>
            Email
            <input name="email" type="email" autoComplete="username" required />
          </label>
          <label>
            Password
            <input
              name="password"
              type="password"
              autoComplete="current-password"
              required
            />
          </label>
          <button>Sign in</button>
          <p role="alert">{error}</p>
        </form>
      </main>
    );
  return (
    <>
      <header>
        <div className="workspace-title">{brand}<h1>Device map</h1></div>
        <div className="flex items-center gap-4">
          <button
            onClick={() => {
              showInvite(!invite);
              setCode("");
              fail("");
            }}
          >
            {invite ? "Close invitation" : "+ Create invitation"}
          </button>
          <span className="account">{account}</span>
          <button
            className="quiet"
            onClick={() => {
              auth("");
              setDevices([]);
              select("");
              setCode("");
              showInvite(false);
              fail("");
              setPollError("");
            }}
          >
            Sign out
          </button>
        </div>
      </header>
      <main className="dashboard">

        {invite && (
          <form className="invite" onSubmit={submit}>
            <label>
              Member email
              <input type="email" name="email" required />
            </label>
            <button>Create code</button>
            {code && (
              <p>
                One-time code <code>{code}</code>
              </p>
            )}
          </form>
        )}
        {(error || pollError) && (
          <p role="alert">{error || "Map refresh failed. " + pollError}</p>
        )}
        <section className="layout">
          <aside>
            <h2>
              Devices <small>{devices.length}</small>
            </h2>
            {devices.length === 0 && <p>No enrolled devices loaded.</p>}
            <label>Find device<input type="search" value={search} onChange={e=>setSearch(e.target.value)} /></label>
            <label>Sharing status<select value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}>
              <option value="">All devices</option>
              {["active","paused","stopped","Waiting for first location"].map(s=><option key={s}>{s}</option>)}
            </select></label>
            {devices.length > 0 && !visibleDevices.length && <p>No matching devices.</p>}
            {visibleDevices.map((item) => (
              <button
                key={item.id}
                aria-pressed={selected === item.id}
                className={"device " + (selected === item.id ? "chosen" : "")}
                onClick={() => select(item.id)}
              >
                <b>{item.name}</b>
                <span>{sharingLabel(item)}</span>
              </button>
            ))}
          </aside>
          <article>
            {d?.latitude != null && d.longitude != null ? (
              <MapView devices={devices} selected={selected} select={select} />
            ) : d ? (
              <section className="detail" role="status">
                <h2>No location received from {d.name} yet</h2>
                <p>Open Fieldline on that phone, tap Start sharing, and keep the app visible until the first location arrives.</p>
              </section>
            ) : null}
            {d && (
              <section className="detail">
                <p className="eyebrow">
                  {!d.measured
                    ? "Awaiting first point"
                    : !d.current_session ||
                        d.state !== "active" ||
                        (age ?? 0) * 1000 >= staleMs
                      ? "Last known"
                      : "Current position"}
                </p>
                <h2>{d.name}</h2>
                <dl>
                  {Object.entries({
                    Sharing: sharingLabel(d),
                    Measured: d.measured
                      ? new Date(d.measured).toLocaleString()
                      : "—",
                    "Update age":
                      age === null
                        ? "—"
                        : age < 60
                          ? age + " s"
                          : Math.floor(age / 60) + " min",
                    "Last reported battery": d.battery_percent == null ? "Not reported" : d.battery_percent + "%",
                    ...(d.battery_measured ? {"Battery update": new Date(d.battery_measured).toLocaleString()} : {}),
                    Coordinates: d.latitude === null || d.longitude === null ? "—" : d.latitude.toFixed(5) + ", " + d.longitude.toFixed(5),
                    "Accuracy radius":
                      d.accuracy === null ? "—" : "± " + d.accuracy + " m",
                  }).map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}
          </article>
        </section>
      </main>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
