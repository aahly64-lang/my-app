package il.board.transit;
import java.util.*;
import java.io.*;
public class CompilerCheck {
  public static void main(String[] args)throws Exception {
    if(Timetable.clock("26:02:03")!=93723) throw new AssertionError("night");
    if(!Timetable.split("a,\"b,c\",")[1].equals("b,c")) throw new AssertionError("csv");
    try {Timetable.clock("11:60:02");throw new AssertionError("time");}catch(IOException expected){}
    Map<String,Integer> counts=new TreeMap<>();
    try(PrintWriter out=new PrintWriter(new BufferedWriter(new OutputStreamWriter(new FileOutputStream(args[1]),"UTF-8")))){
      new Timetable(new Timetable.Sink(){
        public void progress(int n){}
        public void insert(String table,Object... values) {
          counts.put(table,counts.getOrDefault(table,0)+1);
          out.print(table);
          for(Object v:values){out.print('\t');out.print(v);}
          out.println();
        }
      }).compile(new File(args[0]),args[2]);
      if(out.checkError())throw new IOException();
    }
    System.out.println(counts);
  }
}
