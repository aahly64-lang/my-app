import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, useWindowDimensions, Linking, Pressable } from 'react-native';
import MapView, { PROVIDER_GOOGLE, Marker, Polyline, Circle, LatLng } from 'react-native-maps';
import { useThemedStyles } from '../../src/theme';
import { PaneModal as Modal } from '../../src/perf';
import { styles } from './styles';
import { Button } from './Places';
import { Point, Segment } from './Geometry';
import * as q from './queries';

const coordinate = (p: Point): LatLng => ({ latitude: p.lat, longitude: p.lon });
const color = { bus: '#1264cb', rail: '#8740bb', walk: '#626e7a' };
export type MapPin = Point & { name: string };
export type MapBus = Point & { line: string };
function Surface({ segments, pins, point, buses, schematic, height }: { segments: Segment[]; pins: MapPin[]; point?: q.Stop; buses: MapBus[]; schematic: boolean; height: number }) {
  const map = useRef<MapView>(null), [ready, setReady] = useState(false), [loaded, setLoaded] = useState(false), [slow, setSlow] = useState(false), [laidOut,setLaidOut]=useState(false);
  const path = useMemo(() => segments.flatMap(s=>s.points).map(coordinate),[segments]);
  const fit = () => {
    if (path.length > 1) map.current?.fitToCoordinates(path,{edgePadding:{top:45,right:42,bottom:45,left:42},animated:false});
    else if (path.length) map.current?.animateToRegion({...path[0],latitudeDelta:0.02,longitudeDelta:0.02},200);
  };
  useEffect(()=>{if (ready&&laidOut) fit();},[ready,laidOut,path]);
  useEffect(()=>{
    if (loaded || schematic) return;
    const id=setTimeout(()=>setSlow(true),12000);return ()=>clearTimeout(id);
  },[loaded,schematic]);
  const center = path[0] ?? {latitude:31.8,longitude:35.1};
  const s=useThemedStyles(styles);
  return <View>
    <View style={{height,borderRadius:14,overflow:'hidden'}} onLayout={()=>setLaidOut(true)}>
      <MapView ref={map} provider={PROVIDER_GOOGLE} style={StyleSheet.absoluteFill} mapType={schematic?'none':'standard'}
        initialRegion={{...center,latitudeDelta:0.08,longitudeDelta:0.08}}
        onMapReady={()=>setReady(true)} onMapLoaded={()=>{setLoaded(true);setSlow(false);}}
        toolbarEnabled={false} showsMyLocationButton={false} showsUserLocation={false}
        moveOnMarkerPress={false} scrollDuringRotateOrZoomEnabled
        rotateEnabled={false} pitchEnabled={false}>
        {segments.filter(seg=>seg.points.length>1).map((seg,i)=>
          <Polyline key={i} coordinates={seg.points.map(coordinate)} strokeColor={seg.kind==='walk'&&seg.verified?'#087e71':color[seg.kind]} strokeWidth={seg.kind==='walk'?4:5}
            lineDashPattern={!seg.verified||seg.kind==='walk'?[7,7]:undefined} geodesic={false}/>)}
        {pins.map((p,i)=><Marker key={i} coordinate={coordinate(p)} title={p.name} pinColor={i===0?'green':i===pins.length-1?'red':'blue'}/>)}
        {buses.map((b,i)=><Marker key={'bus'+i} coordinate={coordinate(b)} title={'קו '+b.line+' · מיקום אחרון'} anchor={{x:0.5,y:0.5}} zIndex={5}>
          <View style={s.busPin}><Text style={s.busPinText}>{b.line}</Text></View>
        </Marker>)}
        {point&&<>
          {!!point.accuracy&&<Circle center={coordinate(point)} radius={point.accuracy} fillColor="rgba(36,110,245,0.15)" strokeColor="#5391ef" strokeWidth={1}/>}
          <Circle center={coordinate(point)} radius={8} fillColor="#246ef5" strokeColor="#ffffff" strokeWidth={2}/>
          <Marker coordinate={coordinate(point)} title="המיקום שלי" anchor={{x:0.5,y:0.5}} tracksViewChanges={false}>
            <View style={{width:19,height:19,borderRadius:10,borderWidth:3,borderColor:'#fff',backgroundColor:'#246ef5'}}/>
          </Marker>
        </>}
      </MapView>
    </View>
    {!schematic && slow && !loaded && <Text style={s.warning}>המפה עדיין לא נטענה. בדקו חיבור לרשת ושמפתח Google Maps מורשה לגרסת הבדיקה.</Text>}
    <View style={s.wrap}>
      <Button label="התאמה למסלול" icon="maximize" action={fit}/>
      {point&&<Button label="המיקום שלי במפה" icon="crosshair" action={()=>map.current?.animateToRegion({...coordinate(point),latitudeDelta:0.015,longitudeDelta:0.015},300)}/>}
      {buses.map((b,i)=><Button key={'bus'+i} label={'איפה קו '+b.line} icon="truck" action={()=>map.current?.animateToRegion({...coordinate(b),latitudeDelta:0.015,longitudeDelta:0.015},300)}/>)}
    </View>
  </View>;
}
export function TransitMap({segments,pins,point,buses=[]}:{segments:Segment[];pins:MapPin[];point?:q.Stop;buses?:MapBus[]}){
  const s=useThemedStyles(styles);
  const {height:windowHeight}=useWindowDimensions();
  const [open,setOpen]=useState(false),[schematic,setSchematic]=useState(false);
  const missing=segments.some(x=>x.kind!=='walk'&&!x.verified&&!x.inferredRail),walking=segments.some(x=>x.kind==='walk');
  const osm = (walking||segments.some(seg=>seg.inferredRail)) ? <Pressable accessibilityRole="link" onPress={()=>Linking.openURL('https://www.openstreetmap.org/copyright').catch(()=>{})}><Text style={s.small}>© OpenStreetMap contributors · ODbL 1.0</Text></Pressable> : null;
  const controls=<View style={s.wrap}>
    <Button label={schematic?'הצגת Google Maps':'תרשים ללא רחובות'} icon="layers" action={()=>setSchematic(!schematic)}/>
    <Button label={open?'סגירת מפה מלאה':'מפה במסך מלא'} icon={open?'minimize':'maximize-2'} action={()=>setOpen(!open)}/>
  </View>;
  // Only one native map is mounted at a time. No Places/Routes requests.
  return <View style={s.section}>
    <Text style={s.title}>{schematic?'תרשים מסלול':'Google Maps'}</Text>
    {!open&&<Surface segments={segments} pins={pins} point={point} buses={buses} schematic={schematic} height={340}/>}
    {!open&&controls}
    <Text style={s.small}>כחול: אוטובוס · סגול: רכבת · ירוק מקווקו: שביל הליכה · אפור: מעבר משוער</Text>
    {missing&&<Text style={s.small}>תוואי מקווקו של קו הוא חיבור משוער בין תחנות, לא נתיב כביש. עדכון הלוח עשוי להוסיף תוואים רשמיים.</Text>}
    {walking&&<Text style={s.small}>קטעי הליכה מבוססי OpenStreetMap מוצגים בירוק; אפור מסמן חיבור משוער, כולל כניסה לתחנה. לניווט פנו למפות.</Text>}
    {segments.some(seg=>seg.inferredRail)&&<Text style={s.small}>תוואי רכבת ישראל מקווקו מבוסס מסילות OpenStreetMap, אינו נתיב רשמי של הרכבת.</Text>}
    {osm}
    {open&&<Modal visible onRequestClose={()=>setOpen(false)} animationType="slide">
      <View style={[s.page,{padding:16,flex:1}]}>
        {controls}
        {osm}
        <View style={{flex:1}}><Surface segments={segments} pins={pins} point={point} buses={buses} schematic={schematic} height={Math.max(260,windowHeight-185)}/></View>
      </View>
    </Modal>}
  </View>;
}
