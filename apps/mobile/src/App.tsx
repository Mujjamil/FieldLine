import React, { useEffect, useState } from "react";
import {
  AppState,
  Button,
  Linking,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import * as Location from "expo-location";
import { disclosure, version } from "@field/shared";
import * as sharing from "./sharing";
export default function App() {
  const [model, setModel] = useState(sharing.snapshot),
    [ready, setReady] = useState(false),
    [busy, setBusy] = useState(false);
  const [auth, setAuth] = useState(""),
    [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [code, setCode] = useState(""),
    [name, setName] = useState("Android phone");
  const [granted, setGranted] = useState(false),
    [blocked, setBlocked] = useState(false);
  async function refresh() {
    const p = await Location.getForegroundPermissionsAsync();
    setGranted(p.granted);
    setBlocked(!p.canAskAgain);
  }
  useEffect(() => {
    const unsubscribe = sharing.subscribe(() => setModel(sharing.snapshot()));
    sharing
      .initialize()
      .then(() => {
        setReady(true);
        void refresh().catch(sharing.report);
        void sharing.sync();
      })
      .catch(sharing.report);
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active" && sharing.snapshot().session?.state === "active")
        void sharing.close("paused").catch(sharing.report);
      if (state === "active") {
        void refresh().catch(sharing.report);
        void sharing.sync();
      }
    });
    const timer = setInterval(() => void sharing.sync(), 5000);
    return () => {
      unsubscribe();
      sub.remove();
      clearInterval(timer);
    };
  }, []);
  function run(fn: () => Promise<void>) {
    setBusy(true);
    sharing.report("");
    fn()
      .catch(sharing.report)
      .finally(() => setBusy(false));
  }
  function input(
    label: string,
    value: string,
    set: (s: string) => void,
    secret = false,
  ) {
    return (
      <View>
        <Text>{label}</Text>
        <TextInput
          autoCapitalize="none"
          secureTextEntry={secret}
          value={value}
          onChangeText={set}
          style={{
            borderWidth: 1,
            borderColor: "#82968c",
            padding: 12,
            borderRadius: 6,
            marginTop: 5,
          }}
        />
      </View>
    );
  }
  const button = (label: string, fn: () => Promise<void>, disabled = false) => (
    <Button
      title={label}
      color="#175946"
      disabled={busy || disabled}
      onPress={() => run(fn)}
    />
  );
  const state = model.session?.state ?? "stopped";
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 26, paddingTop: 64, gap: 18 }}
    >
      <Text style={{ fontSize: 17, color: "#175946", fontWeight: "700" }}>
        Fieldline
      </Text>
      <Text style={{ fontSize: 30, fontWeight: "600" }}>
        {!ready
          ? "Opening device"
          : !model.token
            ? auth
              ? "Enroll this device"
              : "Sign in"
            : !model.accepted
              ? "Location disclosure"
              : "Location sharing"}
      </Text>
      {ready &&
        !model.token &&
        (!auth ? (
          <>
            {input("Email", email, setEmail)}
            {input("Password", password, setPassword, true)}
            {button("Sign in", async () => {
              const r = await sharing.request("/login", { email, password });
              if (r.role !== "member") throw Error("Use your member account");
              setPassword("");
              setAuth(r.token);
            })}
          </>
        ) : (
          <>
            {input("Invitation code", code, setCode)}
            {input("Device name", name, setName)}
            {button("Redeem invitation", async () => {
              const r = await sharing.request("/enroll", { code, name }, auth);
              await sharing.enroll(r.token);
              setAuth("");
            })}
          </>
        ))}
      {model.token &&
        (!model.accepted ? (
          <>
            <Text>{disclosure}</Text>
            <Text>Policy {version}</Text>
            {button("Accept disclosure", async () => {
              await sharing.request("/consent", { version });
              await sharing.accept();
            })}
          </>
        ) : (
          <>
            <Text accessibilityLiveRegion="polite">
              Sharing {state}
              {model.session?.pending ? " · Waiting to sync" : ""}
            </Text>
            {!granted && (
              <>
                <Text>
                  While-in-use location permission is required to share.
                </Text>
                {button(
                  blocked
                    ? "Open Android settings"
                    : "Grant location permission",
                  async () => {
                    if (blocked) {
                      await Linking.openSettings();
                      return;
                    }
                    const p =
                      await Location.requestForegroundPermissionsAsync();
                    setGranted(p.granted);
                    setBlocked(!p.canAskAgain);
                    if (!p.granted)
                      sharing.report("Permission denied. Sharing is off.");
                  },
                )}
              </>
            )}
            <Text>
              Leaving the app pauses sharing. {model.queued} points waiting to
              upload.
            </Text>
            {button(
              "Start sharing",
              sharing.start,
              !granted || state === "active" || model.session?.pending,
            )}
            <Button
              title="Pause"
              disabled={state !== "active"}
              onPress={() => void sharing.close("paused").catch(sharing.report)}
            />
            <Button
              title="Stop"
              disabled={state === "stopped"}
              onPress={() =>
                void sharing.close("stopped").catch(sharing.report)
              }
            />
          </>
        ))}
      {!!model.message && (
        <Text accessibilityLiveRegion="polite" style={{ color: "#873914" }}>
          {model.message}
        </Text>
      )}
    </ScrollView>
  );
}
