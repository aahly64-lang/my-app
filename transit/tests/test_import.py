import sqlite3
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from build import build, normal, seconds

# Jan 4 is Monday. Remove it, add Tuesday. First stop is a terminal.
TABLES = {
    'agency': 'agency_id,agency_name,agency_timezone\na,מפעיל,Asia/Jerusalem',
    'calendar': 'service_id,sunday,monday,tuesday,wednesday,thursday,friday,saturday,start_date,end_date\n'
                's,0,1,0,0,0,0,0,20270104,20270106\nq,0,0,1,0,0,0,0,20270104,20270106',
    'calendar_dates': 'service_id,date,exception_type\ns,20270104,2\ns,20270105,1',
    'routes': 'agency_id,route_id,route_short_name,route_long_name,route_type\na,b,10,"צפון, דרום",3\na,d,20,המשך,3',
    'stops': 'stop_id,stop_code,stop_name,stop_desc,stop_lat,stop_lon,location_type\n'
             '1,010,ת״א צפון,עיר: תל אביב רציף: 1,32,35,1\n'
             '2,012,מרכז,,32.002,35,0\n3,013,דרום,,32.004,35,0\n4,014,מזרח,,32.005,35,0',
    'trips': 'trip_id,route_id,trip_headsign,service_id\nt1,b,דרום,s\nt2,b,דרום,s\nt3,d,מזרח,q',
    'stop_times': 'trip_id,stop_id,stop_sequence,arrival_time,departure_time,pickup_type,drop_off_type\n'
                  't1,1,1,23:55:00,23:55:00,0,1\nt1,2,2,24:05:00,24:06:00,0,0\n'
                  't1,3,3,24:10:00,24:10:00,1,0\n'
                  't2,1,1,24:05:00,24:05:00,0,1\nt2,2,2,24:15:00,24:16:00,0,0\n'
                  't2,3,3,24:20:00,24:20:00,1,0\n'
                  't3,2,1,24:12:00,24:12:00,0,1\nt3,4,2,24:20:00,24:20:00,1,0'
}

def fixture(root, changes=None):
    with zipfile.ZipFile(root/'tiny.zip','w') as z:
        for name, body in (TABLES | (changes or {})).items():
            z.writestr(name+'.txt',body.encode('utf-8-sig'))
    return build(root/'tiny.zip',root/'tiny.db')

class Import(unittest.TestCase):
    def test_schedule(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            report = fixture(root)
            self.assertEqual((report['patterns'],report['events'],report['trips']),(2,8,3))
            db = sqlite3.connect(root/'tiny.db')
            self.assertEqual(db.execute('SELECT DISTINCT days FROM runs').fetchall(),[(2,)])
            self.assertEqual(db.execute("SELECT name FROM routes WHERE line='10'").fetchone()[0],'צפון, דרום')
            self.assertEqual(db.execute("SELECT code,city FROM stops WHERE id='1'").fetchone(),('010','תל אביב'))
            db.close()

    def test_bad_input_keeps_working_copy(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            fixture(root)
            before = (root/'tiny.db').read_bytes()
            for changes in [{'trips':'broken'}, {'stop_times':TABLES['stop_times'].replace('24:10','23:10')},
                            {'frequencies':'unsupported'}, {'stops':TABLES['stops'].replace('1,010','9,010')}]:
                with self.assertRaises(ValueError):
                    fixture(root,changes)
                self.assertEqual((root/'tiny.db').read_bytes(),before)

    def test_time_and_search(self):
        self.assertEqual(seconds('25:01:30'),90090)
        self.assertEqual(normal('ת״א / בֵּית-אל'), 'תא בית אל')
        with self.assertRaises(ValueError):
            seconds('24:62:00')

if __name__=='__main__':
    if len(sys.argv)==2 and sys.argv[1]=='--fixture':
        root = Path(__file__).resolve().parents[1]/'.cache'
        root.mkdir(exist_ok=True)
        fixture(root)
    else:
        unittest.main()
