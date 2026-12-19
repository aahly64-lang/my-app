package il.board.transit;
import java.net.*;
public final class FeedStatusCheck {
  static void check(boolean yes){if(!yes)throw new AssertionError();}
  static final class Fake extends HttpURLConnection {
    boolean disconnected=false;
    Fake(int code)throws Exception{super(new URL("https://example.invalid"));responseCode=code;}
    public int getResponseCode(){return responseCode;}
    public long getLastModified(){return 1797638400000L;}
    public String getHeaderField(String name){return "\"v2\"";}
    public java.io.InputStream getInputStream(){throw new AssertionError("must not download");}
    public void disconnect(){disconnected=true;}
    public boolean usingProxy(){return false;}
    public void connect(){}
  }
  public static void main(String[] args)throws Exception {
    Fake f=new Fake(200);
    FeedStatus.Headers remote=FeedStatus.head(f);
    check("HEAD".equals(f.getRequestMethod())&&f.disconnected&&!f.getInstanceFollowRedirects()&&f.getConnectTimeout()==2000&&f.getReadTimeout()==2000);
    long now=remote.modified+1000;
    check("new".equals(FeedStatus.classify(FeedStatus.PINNED,new FeedStatus.Headers(0,""),remote,now)));
    check("same".equals(FeedStatus.classify("other",remote,remote,now)));
    check("new".equals(FeedStatus.classify("other",new FeedStatus.Headers(0,"\"v1\""),remote,now)));
    check("unknown".equals(FeedStatus.classify("other",new FeedStatus.Headers(0,""),remote,now)));
    check("unknown".equals(FeedStatus.classify("other",new FeedStatus.Headers(0,""),new FeedStatus.Headers(0,""),now)));
    Fake bad=new Fake(405);
    try {FeedStatus.head(bad);throw new AssertionError();}catch(java.io.IOException expected){check(bad.disconnected&&"HEAD".equals(bad.getRequestMethod()));}
    System.out.println("HEAD only, header comparison and HTTP failure passed");
  }
}
