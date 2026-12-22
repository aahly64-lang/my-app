package il.board.transit;

import android.content.*;
import android.database.*;
import android.database.sqlite.*;
import android.net.*;
import android.os.*;
import com.facebook.react.ReactPackage;
import com.facebook.react.bridge.*;
import com.facebook.react.uimanager.ViewManager;
import java.io.*;
import java.net.URL;
import java.security.*;
import java.text.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.net.ssl.HttpsURLConnection;

public final class UpdatesPackage implements ReactPackage {
  @Override public List<NativeModule> createNativeModules(ReactApplicationContext ctx) {
    return Arrays.<NativeModule>asList(new ScheduleUpdates(ctx), new TransitPosition(ctx),new LiveBuses(ctx));
  }
  @Override public List<ViewManager> createViewManagers(ReactApplicationContext ctx) {
    return Collections.emptyList();
  }
  public static final class ScheduleUpdates extends ReactContextBaseJavaModule {
    static final String SOURCE="https://gtfs.mot.gov.il/gtfsfiles/israel-public-transportation.zip";
    static final long MAX=400L*1024*1024;
    static final AtomicBoolean running=new AtomicBoolean();
    static final ExecutorService executor=Executors.newSingleThreadExecutor();
    static final ExecutorService probeExecutor=Executors.newSingleThreadExecutor();
    static final AtomicBoolean probing=new AtomicBoolean();
    static volatile boolean cancel;
    static volatile String status="";
    final File dir;
    final SharedPreferences prefs;
    final ReactApplicationContext ctx;
    ScheduleUpdates(ReactApplicationContext ctx) {
      super(ctx);this.ctx=ctx;
      dir=new File(ctx.getFilesDir(),"SQLite");
      prefs=ctx.getSharedPreferences("board_schedule_v1",Context.MODE_PRIVATE);
    }
    @Override public String getName(){return "ScheduleUpdates";}
    static boolean legal(String name){return name!=null && name.matches("(schedule-[0-9a-f]{16}|feed2?-[0-9a-f]{64})\\.db");}
    static String today(){
      SimpleDateFormat format=new SimpleDateFormat("yyyy-MM-dd",Locale.US);
      format.setTimeZone(TimeZone.getTimeZone("Asia/Jerusalem"));return format.format(new Date());
    }
    private boolean unmetered(){
      ConnectivityManager m=(ConnectivityManager)ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
      NetworkCapabilities c=m.getNetworkCapabilities(m.getActiveNetwork());
      return c!=null && c.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
        &&c.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)&&!m.isActiveNetworkMetered();
    }
    static void check(boolean valid,String code)throws IOException{if(!valid)throw new IOException(code);}
    static void continuing()throws IOException{check(!cancel,"cancelled");}
    static String scalar(SQLiteDatabase db,String sql){return DatabaseUtils.stringForQuery(db,sql,null);}
    static long number(SQLiteDatabase db,String sql){return DatabaseUtils.longForQuery(db,sql,null);}
    static String digest(File file) throws Exception {
      MessageDigest d=MessageDigest.getInstance("SHA-256");
      try(InputStream in=new BufferedInputStream(new FileInputStream(file))){
        byte[] buf=new byte[65536];int count;
        while((count=in.read(buf))!=-1){continuing();d.update(buf,0,count);}
      }
      StringBuilder hex=new StringBuilder();
      for(byte b:d.digest())hex.append(String.format(Locale.US,"%02x",b&255));
      return hex.toString();
    }
    static SQLiteDatabase read(File file){
      return SQLiteDatabase.openDatabase(file.getAbsolutePath(),null,SQLiteDatabase.OPEN_READONLY|SQLiteDatabase.NO_LOCALIZED_COLLATORS);
    }
    private boolean valid(String name){
      if(!legal(name)||!name.startsWith("feed"))return false;
      File file=new File(dir,name); if(!file.isFile())return false;
      try(SQLiteDatabase db=read(file)){
        return (name.equals("feed-"+scalar(db,"SELECT digest FROM meta")+".db")||name.equals("feed2-"+scalar(db,"SELECT digest FROM meta")+".db"))&&
          "ok".equals(scalar(db,"PRAGMA quick_check"));
      }catch(Exception invalid){return false;}
    }
    @ReactMethod public void selected(String shipped,Promise p){
      executor.execute(()->{
        String active=prefs.getString("selected",""),previous=prefs.getString("previous","");
        if(!valid(active))active=valid(previous)?previous:shipped;
        if(!active.equals(shipped)&&new File(dir,shipped).isFile()){
          try(SQLiteDatabase bundled=read(new File(dir,shipped));SQLiteDatabase next=read(new File(dir,active))){
            if(scalar(bundled,"SELECT firstDay FROM meta").compareTo(scalar(next,"SELECT firstDay FROM meta"))>0 ||
              (scalar(bundled,"SELECT digest FROM meta").equals(scalar(next,"SELECT digest FROM meta")) && number(next,"SELECT COUNT(*) FROM sqlite_master WHERE name='shape_geometry' AND type='table'")==0))active=shipped;
          }catch(Exception bad){active=shipped;}
        }
        if(!running.get()){
          File[] files=dir.listFiles();
          if(files!=null)for(File f:files){
            String n=f.getName();
            if(n.startsWith("feed")&&legal(n)&&!n.equals(active)&&!n.equals(previous))f.delete();
          }
          new File(dir,"next.zip").delete();SQLiteDatabase.deleteDatabase(new File(dir,"next.tmp.db"));
        }
        p.resolve(active);
      });
    }
    @ReactMethod public void rollback(String shipped,Promise p){
      executor.execute(()->{
        String previous=prefs.getString("previous","");
        String chosen=valid(previous)?previous:shipped;
        if(!prefs.edit().putString("selected",chosen).remove("previous").remove("lastModified").commit()){
          p.reject("storage","rollback");return;
        }
        p.resolve(chosen);
      });
    }
    @ReactMethod public void progress(Promise p){p.resolve(status);}
    @ReactMethod public void stop(){cancel=true;}
    @ReactMethod public void probe(String current,Promise p){
      if(!legal(current)||!probing.compareAndSet(false,true)){p.reject("busy","busy");return;}
      probeExecutor.execute(()->{
        WritableMap result=Arguments.createMap();
        try {
          String hash;
          try(SQLiteDatabase db=read(new File(dir,current))){hash=scalar(db,"SELECT digest FROM meta");}
          FeedStatus.Headers installed=new FeedStatus.Headers(prefs.getLong("feed.modified."+hash,0),prefs.getString("feed.etag."+hash,""));
          FeedStatus.Headers remote=FeedStatus.head((HttpsURLConnection)new URL(SOURCE).openConnection());
          result.putString("kind",FeedStatus.classify(hash,installed,remote,System.currentTimeMillis()));
          result.putDouble("modified",remote.modified);
        }catch(Exception e){result.putString("kind","unavailable");result.putDouble("modified",0);}
        finally{probing.set(false);}
        p.resolve(result);
      });
    }
    SharedPreferences.Editor remember(SharedPreferences.Editor e,String hash,FeedStatus.Headers h){
      return e.putLong("feed.modified."+hash,h.modified).putString("feed.etag."+hash,h.etag);
    }
    @ReactMethod public void refresh(String current,boolean automatic,Promise p){
      if(automatic&&!unmetered()){p.resolve("skip");return;}
      if(!legal(current)||!running.compareAndSet(false,true)){p.reject("busy","busy");return;}
      cancel=false;status="מתחבר למשרד התחבורה…";
      executor.execute(()->{
        File zip=new File(dir,"next.zip"),temp=new File(dir,"next.tmp.db");
        try{
          Thread.currentThread().setPriority(Thread.NORM_PRIORITY-1);
          p.resolve(update(current,automatic,zip,temp));
        }catch(Exception e){
          String code=e.getMessage();
          if(!Arrays.asList("cancelled","metered","space","old","unsafe","invalid","busy","storage","network","memory").contains(code))code="invalid";
          p.reject(code,code);
        }catch(OutOfMemoryError e){p.reject("memory","memory");}
        finally{
          zip.delete();SQLiteDatabase.deleteDatabase(temp);
          status="";running.set(false);
        }
      });
    }
    FeedStatus.Headers download(File file,boolean automatic)throws Exception {
      HttpsURLConnection conn=(HttpsURLConnection)new URL(SOURCE).openConnection();
      try{
        conn.setInstanceFollowRedirects(false);
        conn.setConnectTimeout(20000);conn.setReadTimeout(45000);
        conn.setRequestProperty("Accept-Encoding","identity");
        conn.setRequestProperty("User-Agent","PersonalBoardTransit/0.10 (Android)");
        int code=conn.getResponseCode();
        check(code==200,"network");
        long bytes=conn.getContentLength();check(bytes<=MAX,"unsafe");
        long written=0,report=0;
        try(InputStream in=conn.getInputStream();FileOutputStream out=new FileOutputStream(file)){
          byte[] buf=new byte[65536];int n;
          while((n=in.read(buf))!=-1){
            continuing();written+=n;check(written<=MAX,"unsafe");out.write(buf,0,n);
            if(written>=report){
              check(!automatic||unmetered(),"metered");
              status="מוריד לוח · "+written/1048576+(bytes>0?" / "+bytes/1048576:"")+" MB";
              report=written+1048576;
            }
          }
        }
        check(written>0&&(bytes<0||written==bytes),"network");
        return FeedStatus.headers(conn);
      } finally {conn.disconnect();}
    }
    String update(String current,boolean automatic,File zip,File temp)throws Exception{
      check(dir.getUsableSpace()>650L*1024*1024,"space");
      File previous=new File(dir,current);
      String prior,first,last;boolean haveShapes;
      try(SQLiteDatabase old=read(previous)){
        haveShapes=number(old,"SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='shape_geometry'")>0 && number(old,"SELECT COUNT(*) FROM shape_geometry")>0;
        prior=scalar(old,"SELECT digest FROM meta");first=scalar(old,"SELECT firstDay FROM meta");last=scalar(old,"SELECT lastDay FROM meta");
      }
      FeedStatus.Headers headers;
      try{headers=download(zip,automatic);}catch(IOException e){
        continuing();
        if("metered".equals(e.getMessage())||"unsafe".equals(e.getMessage()))throw e;
        throw new IOException("network");
      }
      status="מאמת קובץ…";
      String hash=digest(zip);
      if(hash.equals(prior)&&haveShapes){
        SharedPreferences.Editor e=prefs.edit().putLong("checked",System.currentTimeMillis());
        remember(e,hash,headers).apply();return "same";
      }
      continuing();
      status="מכין תחנות וקווים…";
      SQLiteDatabase.deleteDatabase(temp);
      try(SQLiteDatabase db=SQLiteDatabase.openDatabase(temp.getAbsolutePath(),null,SQLiteDatabase.CREATE_IF_NECESSARY|SQLiteDatabase.NO_LOCALIZED_COLLATORS)){
        db.disableWriteAheadLogging();
        db.execSQL("ATTACH DATABASE ? AS old",new Object[]{previous.getAbsolutePath()});
        db.beginTransaction();
        try{
          for(String sql:Schema.TABLES)db.execSQL(sql);
          try(Bindings store=new Bindings(db)){new Timetable(store).compile(zip,hash);}
          status="בודק כיסוי ומסדר מפתח חיפוש…";
          String start=scalar(db,"SELECT firstDay FROM main.meta"),end=scalar(db,"SELECT lastDay FROM main.meta");
          check(start.compareTo(first)>=0&&start.compareTo(today())<=0&&end.compareTo(today())>=0&&end.compareTo(last)>=0,"old");
          check(number(db,"SELECT COUNT(*) FROM main.stops")>=25000&&number(db,"SELECT COUNT(*) FROM main.runs")>=100000
            &&number(db,"SELECT COUNT(*) FROM main.routes WHERE mode=2")>0,"invalid");
          for(String sql:Schema.FINISH){continuing();db.execSQL(sql);}
          if(number(db,"SELECT COUNT(*) FROM old.sqlite_master WHERE type='table' AND name='walk_geometry'")>0)
            db.execSQL("INSERT INTO main.walk_geometry SELECT g.* FROM old.walk_geometry g JOIN main.walks w ON w.a=g.a AND w.b=g.b");
          if(number(db,"SELECT COUNT(*) FROM old.sqlite_master WHERE type='table' AND name='rail_geometry'")>0)
            db.execSQL("INSERT INTO main.rail_geometry SELECT g.* FROM old.rail_geometry g JOIN old.stops a ON a.id=g.a JOIN old.stops b ON b.id=g.b JOIN main.stops x ON x.id=a.id AND x.code=a.code AND x.lat=a.lat AND x.lon=a.lon JOIN main.stops y ON y.id=b.id AND y.code=b.code AND y.lat=b.lat AND y.lon=b.lon");
          check(number(db,"SELECT COUNT(DISTINCT stop) FROM main.visits")>=25000,"invalid");
          db.setTransactionSuccessful();
        }finally{db.endTransaction();}
        db.execSQL("DETACH DATABASE old");
        check("ok".equals(scalar(db,"PRAGMA quick_check")),"invalid");
      }
      continuing();
      String name="feed2-"+hash+".db";File dest=new File(dir,name);
      check(temp.renameTo(dest),"storage");
      check(remember(prefs.edit().putLong("checked",System.currentTimeMillis()),hash,headers)
          .putString("previous",current).putString("selected",name).commit(),"storage");
      return name;
    }
    private static final class Bindings implements Timetable.Sink,AutoCloseable{
      final SQLiteDatabase db;final Map<String,SQLiteStatement> statements=new HashMap<>();
      Bindings(SQLiteDatabase db){this.db=db;}
      @Override public void insert(String table,Object... values){
        SQLiteStatement s=statements.get(table);
        if(s==null){
          StringBuilder sql=new StringBuilder("INSERT INTO main."+table+" VALUES(?");
          for(int i=1;i<values.length;i++)sql.append(",?");
          s=db.compileStatement(sql.append(")").toString());statements.put(table,s);
        }
        for(int i=0;i<values.length;i++)DatabaseUtils.bindObjectToProgram(s,i+1,values[i]);
        s.execute();
      }
      public void progress(int rows)throws IOException{continuing();status="מעבד לוח · "+rows/1000+" אלף זמני תחנות";}
      @Override public void close(){for(SQLiteStatement s:statements.values())s.close();}
    }
  }
}
