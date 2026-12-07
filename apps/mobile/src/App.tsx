import React, { useEffect, useState } from "react";
import {
  AppState,
  Image,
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
import {DMSans_400Regular} from "@expo-google-fonts/dm-sans/400Regular";
import {DMSans_600SemiBold} from "@expo-google-fonts/dm-sans/600SemiBold";

const ink = "#202b39";
const paper = "#f0f4ff";
const blue = "#365ecb";
const styles = StyleSheet.create({
  body: {fontSize:16, lineHeight:23,color:ink},
  status: {padding:16,borderRadius:16,backgroundColor:"#edf2ff",color:"#233f89",fontSize:19,lineHeight:26},
  masthead: {backgroundColor:blue,overflow:"hidden"},
  brand: {flexDirection:"row",alignItems:"center",gap:12,paddingHorizontal:26,paddingBottom:48},
  mark: {width:42,height:42,borderRadius:12},
  sheet: {marginHorizontal:14,marginTop:-26,borderRadius:24,backgroundColor:"#fff",padding:22,gap:16,elevation:2},
  info: {backgroundColor:"#f5f7fc",borderRadius:16,padding:16,gap:4},
  caption: {color:"#495975",fontSize:14,lineHeight:20},
  actions: {flexDirection:"row",gap:10},

  field: {backgroundColor:"#fafbff",borderWidth:1,borderColor:"#c1cbe0",borderRadius:22,padding:14,marginTop:6,fontSize:17,color:ink},
  action: {minHeight:48, paddingHorizontal:16, paddingVertical:11, borderRadius:26, justifyContent:"center",alignItems:"center",borderWidth:1},
});
function Text({style,...props}:TextProps) {
  return <NativeText {...props} style={[styles.body,{fontFamily:isLoaded("DMSans_400Regular")?"DMSans_400Regular":"sans-serif"},style]}/>;
}
function Button({title,onPress,disabled=false,color,expand=false}:{title:string;onPress:()=>void;disabled?:boolean;color?:string;expand?:boolean}){
  const fill = disabled ? "#eff1f6" : color || "#fff";
  return <Pressable accessibilityRole="button" accessibilityState={{disabled}} disabled={disabled} onPress={onPress}
    style={({pressed})=>[styles.action,expand && {flex:1},{backgroundColor:fill,borderColor:disabled?"#eff1f6":color||"#b1c1e7",opacity:pressed?0.78:1}]}>
    <Text style={{flexShrink:1,textAlign:"center",fontFamily:isLoaded("DMSans_600SemiBold")?"DMSans_600SemiBold":"sans-serif-medium",color:disabled?"#626973":color?"white":ink}}>{title}</Text>
  </Pressable>;
}
export default function App() {
  const [fontsReady]=useFonts({DMSans_400Regular,DMSans_600SemiBold});
  const headingFont=fontsReady?"DMSans_600SemiBold":"sans-serif-medium";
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
      color={blue}
      disabled={busy || disabled}
      onPress={() => run(fn)}
    />
  );
  const state = model.session?.state ?? "stopped";
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      style={{backgroundColor:paper}}
      contentContainerStyle={{paddingBottom:56,width:"100%",maxWidth:580,alignSelf:"center"}}
    >
      <StatusBar barStyle="light-content" backgroundColor={blue} />
      <View style={styles.masthead}>
        <Image source={require("../assets/map-header.png")} resizeMode="cover"
          accessible={false} importantForAccessibility="no-hide-descendants"
          style={{position:"absolute",top:0,left:0,width:"100%",height:"100%"}} />
        <View style={[styles.brand,{paddingTop:Math.max(48,(StatusBar.currentHeight??24)+14)}]}>
          <Image accessible={false} source={require("../assets/fieldline-icon.png")}
            style={styles.mark} />
          <Text style={{fontSize:22,lineHeight:30,color:"#fff",fontFamily:headingFont}}>Fieldline</Text>
        </View>
      </View>
      <View style={styles.sheet}>
      <Text accessibilityRole="header" style={{fontSize:32,lineHeight:39,fontFamily:headingFont,letterSpacing:-0.8}}>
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
            <View style={styles.actions}>
            <Button expand
              title="Pause"
              disabled={state !== "active"}
              onPress={() => void sharing.close("paused").catch(sharing.report)}
            />
            <Button expand color="#a53c50"
              title="Stop"
              disabled={state === "stopped"}
              onPress={() =>
                void sharing.close("stopped").catch(sharing.report)
              }
            />
            </View>
            <View style={styles.info}>
              <Text style={styles.caption}>Last successful upload</Text>
              <Text style={{fontFamily:headingFont}}>{model.lastUpload ? new Date(model.lastUpload).toLocaleString() : "None yet"}</Text>
            </View>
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
      </View>
    </ScrollView>
  );
}
