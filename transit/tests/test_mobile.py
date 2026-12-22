"""End-to-end replay of the native compiler against a trusted feed and its expected SQLite snapshot."""
import argparse
import sqlite3
from pathlib import Path
import subprocess
import tempfile
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from mobile_schema import tables, finish, write_java
from enrich import digest

ROOT = Path(__file__).resolve().parents[1]
def replay(feed, old, target):
    if target.exists():
        raise ValueError('Choose a new output path')
    with tempfile.TemporaryDirectory() as folder:
        folder=Path(folder)
        write_java(folder/'Schema.java')
        subprocess.run(['java','--module','jdk.compiler/com.sun.tools.javac.Main','-d',folder,
                       ROOT/'preview/native/Timetable.java',ROOT/'tests/CompilerCheck.java',folder/'Schema.java'],check=True)
        def compile_file(path):
            return subprocess.run(['java','-Xmx180m','-cp',folder,'il.board.transit.CompilerCheck',
                                   path,folder/'out.tsv',digest(path)],capture_output=True)
        broken=folder/'broken.zip'
        broken.write_bytes(b'incomplete')
        assert compile_file(broken).returncode != 0
        result=compile_file(feed)
        if result.returncode:
            raise ValueError(result.stderr.decode())
        print(result.stdout.decode())
        db=sqlite3.connect(target,uri=True)
        try:
            db.execute('ATTACH DATABASE ? AS old',(old.as_uri()+'?mode=ro',))
            db.execute('BEGIN')
            for stmt in tables:db.execute(stmt)
            commands={}
            with (folder/'out.tsv').open(encoding='utf8') as source:
                for row in source:
                    table,*values=row.rstrip('\n').split('\t')
                    assert table in ('stops','routes','patterns','visits','runs','meta','ride_shapes','shape_geometry')
                    if table not in commands:
                        commands[table]='INSERT INTO main.'+table+' VALUES ('+','.join('?'*len(values))+')'
                    db.execute(commands[table],values)
            for stmt in finish:db.execute(stmt)
            db.commit()
            for name in ['meta','patterns','runs','visits','routes','stops','walks']:
                fields = 'id,code,name,city,lat,lon' if name=='stops' else '*'
                assert db.execute(f'SELECT count(*) FROM main.{name}').fetchone()==db.execute(f'SELECT count(*) FROM old.{name}').fetchone()
                mismatch=db.execute(f'SELECT {fields} FROM main.{name} EXCEPT SELECT {fields} FROM old.{name} LIMIT 1').fetchone()
                assert not mismatch,(name,mismatch)
            db.execute('DETACH DATABASE old')
            assert db.execute('PRAGMA quick_check').fetchone()==('ok',)
            print('Verified seven tables and integrity. Street tokens are intentionally added to stop search.')
        finally: db.close()
if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('feed',type=Path)
    ap.add_argument('reference',type=Path)
    ap.add_argument('output',type=Path)
    args=ap.parse_args()
    replay(args.feed,args.reference.resolve(),args.output)
