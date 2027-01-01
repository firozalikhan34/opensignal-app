import csv,json,sys,tempfile,unittest
from datetime import datetime,timezone
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'python'))
from company_research import research_batch,company_fundamentals,company_news
from unittest.mock import patch
import market_engine
NOW=datetime(2027,1,2,12,tzinfo=timezone.utc)
class ResearchTests(unittest.TestCase):
 def setUp(self):
  self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup);self.path=Path(self.temp.name)/'index.csv'
  with self.path.open('w') as f:
   w=csv.writer(f);w.writerow(['Company Name','Industry','Symbol','Series','ISIN Code']);w.writerows([[f'Company {i}','IT',f'TEST{i:03}','EQ',f'IN{i:010}'] for i in range(500)])
 def test_full_cycle_weekend_without_market_data(self):
  rows=[];calls=[]
  def news(item,now):return []
  def fundamental(item,now):calls.append(item['symbol']);return {'source':'fixture'}
  for i in range(50):rows.extend(research_batch(self.path,i,['TEST000'],now=NOW,news=news,fundamentals=fundamental)['rows'])
  self.assertEqual(len({r['symbol'] for r in rows}),500);self.assertEqual(len(calls),499)
 def test_provider_validation_and_currency(self):
  data={'timeseries':{'result':[{'quarterlyNetIncome':[{'asOfDate':'2026-09-30','reportedValue':{'raw':7},'currencyCode':'USD'},{'asOfDate':'2028-01-01','reportedValue':{'raw':999},'currencyCode':'USD'}]}]}}
  r=company_fundamentals({'symbol':'A'},NOW,read=lambda _:json.dumps(data).encode());self.assertEqual(r['metrics']['quarterlyNetIncome'],[{'period':'2026-09-30','value':7,'currency':'USD'}]);
  with self.assertRaises(ValueError):company_fundamentals({'symbol':'A'},NOW,read=lambda _:b'{"timeseries":{"result":[]}}')
 def test_news_filters_future_duplicate_stale(self):
  row=lambda title,date:f'<item><title>{title}</title><link>https://news.google.com/a</link><source>Publisher</source><pubDate>{date}</pubDate></item>'
  body='<rss><channel>'+row('Fresh','Fri, 01 Jan 2027 09:00:00 GMT')+row('Fresh','Fri, 01 Jan 2027 09:00:00 GMT')+row('Future','Sun, 03 Jan 2027 09:00:00 GMT')+'</channel></rss>'
  self.assertEqual(len(company_news({'name':'Example Ltd','symbol':'EX'},NOW,read=lambda _:body.encode())),1)
 def test_reit_does_not_break_research_or_enter_equity_pipeline(self):
  with self.path.open() as f: rows=list(csv.reader(f))
  rows[1]=['Bagmane Prime Office REIT','Realty','BAGMANE','RR','INE2OVN25015']
  with self.path.open('w',newline='') as f: csv.writer(f).writerows(rows)
  r=research_batch(self.path,0,[],now=NOW,news=lambda item,now:[],fundamentals=lambda item,now:{})
  self.assertIn('BAGMANE',[row['symbol'] for row in r['rows']])
  with patch.dict('os.environ',{'NIFTY500_CSV_PATH':str(self.path)}),patch.object(market_engine,'fetch_yahoo_candles',return_value=None) as fetch,patch.object(market_engine,'fetch_india_vix',return_value={'source':'Baseline VIX'}),patch.object(market_engine,'fetch_index_snapshot',return_value=None):
   r=market_engine.handle_fetch_and_analyze({'batchIndex':0});self.assertTrue(r['ok']);self.assertEqual(r['attempted'],50);self.assertEqual(r['researchOnly'],1);self.assertEqual(fetch.call_count,98)
 def test_market_batch_bounds_failure_no_synthetic(self):
  with patch.dict('os.environ',{'NIFTY500_CSV_PATH':str(self.path)}),patch.object(market_engine,'fetch_yahoo_candles',return_value=None) as fetch,patch.object(market_engine,'fetch_india_vix',return_value={'source':'Baseline VIX'}),patch.object(market_engine,'fetch_index_snapshot',return_value=None):
   r=market_engine.handle_fetch_and_analyze({'batchIndex':1});self.assertTrue(r['ok']);self.assertEqual(r['attempted'],50);self.assertEqual(fetch.call_count,100);self.assertEqual(r['quotes'],[]);self.assertEqual(r['intradaySignals'],[])
if __name__=='__main__':unittest.main()
