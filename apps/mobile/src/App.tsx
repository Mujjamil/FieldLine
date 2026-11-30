import React, { useEffect, useState } from "react";
import {
  AppState,
  Pressable,
  StatusBar,
  StyleSheet,
  type TextProps,
  Linking,
  ScrollView,
  Text as NativeText,
  TextInput,
  View,
} from "react-native";
import * as Location from "expo-location";
import { disclosure, version } from "@field/shared";
import * as sharing from "./sharing";
import {useFonts, isLoaded} from "expo-font";
import {InstrumentSerif_400Regular} from "@expo-google-fonts/instrument-serif/400Regular";
import {DMSans_400Regular} from "@expo-google-fonts/dm-sans/400Regular";
import {DMSans_600SemiBold} from "@expo-google-fonts/dm-sans/600SemiBold";

const ink = "#202b39";
const paper = "#f7f5ef";
const styles = StyleSheet.create({
  body: {fontSize:16, lineHeight:23,color:ink},
  status: {padding:18, borderLeftWidth:4, borderLeftColor:"#254fbf", backgroundColor:"#e6ecfa",fontSize:20},
  field: {backgroundColor:"#fffefa",borderWidth:1,borderColor:"#a4a9ae",borderRadius:4,padding:13,marginTop:6,fontSize:17,color:ink},
  action: {minHeight:48, paddingHorizontal:16, paddingVertical:11, borderRadius:4, justifyContent:"center",alignItems:"center",borderWidth:1},
});
function Text({style,...props}:TextProps) {
  return <NativeText {...props} style={[styles.body,{fontFamily:isLoaded("DMSans_400Regular")?"DMSans_400Regular":"sans-serif"},style]}/>;
}
function Button({title,onPress,disabled=false,color}:{title:string;onPress:()=>void;disabled?:boolean;color?:string}){
  const fill = disabled ? "#e5e5e0" : color || paper;
  return <Pressable accessibilityRole="button" accessibilityState={{disabled}} disabled={disabled} onPress={onPress}
    style={({pressed})=>[styles.action,{backgroundColor:fill,borderColor:disabled?"#dcddd8":color||"#a4a9ae",opacity:pressed?0.78:1}]}>
    <Text style={{fontFamily:isLoaded("DMSans_600SemiBold")?"DMSans_600SemiBold":"sans-serif-medium",color:disabled?"#626973":color?"white":ink}}>{title}</Text>
  </Pressable>;
}
export default function App() {
  const [fontsReady]=useFonts({InstrumentSerif_400Regular,DMSans_400Regular,DMSans_600SemiBold});
  const headingFont=fontsReady?"InstrumentSerif_400Regular":"serif";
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
          accessibilityLabel={label}
          style={styles.field}
        />
      </View>
    );
  }
  const button = (label: string, fn: () => Promise<void>, disabled = false) => (
    <Button
      title={label}
      color="#254fbf"
      disabled={busy || disabled}
      onPress={() => run(fn)}
    />
  );
  const state = model.session?.state ?? "stopped";
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      style={{backgroundColor:paper}}
      contentContainerStyle={{padding:24,paddingTop:Math.max(48,(StatusBar.currentHeight??24)+16),paddingBottom:60,gap:14,width:"100%",maxWidth:580,alignSelf:"center"}}
    >
      <StatusBar barStyle="dark-content" />
      <View style={{borderBottomWidth:2,borderColor:ink,paddingBottom:12}}><Text style={{ fontSize:28,lineHeight:34,fontFamily:headingFont }}>
        Fieldline
      </Text></View>
      <Text style={{ fontSize:48,lineHeight:54,fontFamily:headingFont,letterSpacing:-1 }}>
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
            <Text accessibilityLiveRegion="polite" style={styles.status}>
              Sharing {state}
              {model.session?.pending ? " · Waiting to sync" : ""}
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
            <Text>Last successful upload: {model.lastUpload ? new Date(model.lastUpload).toLocaleString() : "None yet"}</Text>
            <Text>Balanced location interval: {model.intervalSeconds} seconds</Text>
            <View style={{ flexDirection: "row", gap: 8 }}>
              {[5, 15, 60].map(seconds => <Button key={seconds} title={seconds + " s"} disabled={busy || state === "active" || model.intervalSeconds === seconds} onPress={() => run(() => sharing.setIntervalSeconds(seconds))} />)}
            </View>
            <Text>Change the interval while sharing is paused or stopped. Android determines when a fix is available.</Text>
            <Button title="Location permission settings" onPress={() => void Linking.openSettings().catch(sharing.report)} />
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
