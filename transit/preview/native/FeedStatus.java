package il.board.transit;

import java.net.HttpURLConnection;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

final class FeedStatus {
  static final String PINNED="54645ff39195caf6cba98ea0dd1d3d1b958ca725afee4e9569e870eb4d01aebf";
  static final String SNAPSHOT_DAY="2026-12-17";
  static final class Headers {
    final long modified;
    final String etag;
    Headers(long modified,String etag){this.modified=modified;this.etag=etag==null?"":etag;}
  }
  static Headers headers(HttpURLConnection c){return new Headers(c.getLastModified(),c.getHeaderField("ETag"));}
  static Headers head(HttpURLConnection c)throws Exception {
    try {
      c.setRequestMethod("HEAD");
      c.setInstanceFollowRedirects(false);
      c.setConnectTimeout(2000);c.setReadTimeout(2000);
      c.setUseCaches(false);
      c.setRequestProperty("Accept-Encoding","identity");
      c.setRequestProperty("User-Agent","PersonalBoardTransit/0.14 (Android)");
      if(c.getResponseCode()!=200)throw new java.io.IOException("HEAD unavailable");
      return headers(c);
    } finally {c.disconnect();}
  }
  static String classify(String digest,Headers installed,Headers remote,long now){
    if(remote.modified>now+300000)return "unknown";
    if(!installed.etag.isEmpty()&&!remote.etag.isEmpty()){
      if(!installed.etag.equals(remote.etag))return "new";
      if(installed.modified>0&&remote.modified>installed.modified)return "new";
      return "same";
    }
    if(installed.modified>0&&remote.modified>0){
      return remote.modified>installed.modified?"new":remote.modified==installed.modified?"same":"unknown";
    }
    if(PINNED.equals(digest)&&remote.modified>0){
      SimpleDateFormat f=new SimpleDateFormat("yyyy-MM-dd",Locale.US);
      f.setTimeZone(TimeZone.getTimeZone("Asia/Jerusalem"));
      return f.format(new Date(remote.modified)).compareTo(SNAPSHOT_DAY)>0?"new":"same";
    }
    return "unknown";
  }
}
