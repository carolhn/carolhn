import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateLanguages, escapeXML, fetchProfile, renderAll, renderPending } from './update-stats.mjs';

const profile = {
  repos: [
    { languages: { edges: [{size: 300,node:{name:'TypeScript'}},{size:100,node:{name:'CSS'}}] } },
    { languages: { edges: [{size: 100,node:{name:'TypeScript'}},{size:100,node:{name:'HTML'}}] } },
  ],
  contributions:{
    totalCommitContributions:6,totalPullRequestContributions:2,totalIssueContributions:0,totalPullRequestReviewContributions:0,
    contributionCalendar:{totalContributions:8,weeks:[{contributionDays:[
      {date:'2026-12-13',weekday:0,contributionCount:0},
      {date:'2026-12-14',weekday:1,contributionCount:8},
    ]}]},
  },
};
test('languages aggregate by byte size, not repo count',()=>{
  const langs=aggregateLanguages(profile.repos);
  assert.equal(langs[0].name,'TypeScript');
  assert.equal(langs[0].share,2/3);
  assert.equal(langs.length,3);
  assert.deepEqual(aggregateLanguages([]),[]);
});
test('SVGs include supplied activity and dates, not invented metrics',()=>{
  const cards=renderAll(profile);
  assert.equal(Object.keys(cards).length,4);
  assert.match(cards['stats.svg'],/Contributions: 8/);
  assert.match(cards['languages.svg'],/66\.7%/);
  assert.match(cards['heatmap.svg'],/2026-12-14: 8 contributions/);
  assert.match(cards['heatmap-3d.svg'],/8 contributions\/day/);
  for(const svg of Object.values(cards)) assert.match(svg,/<\/svg>\n$/);
});
test('pending state is explicit and escapes unexpected text',()=>{
  for(const svg of Object.values(renderPending())) assert.match(svg,/Awaiting first refresh/);
  assert.equal(escapeXML('<x & "y">'),'&lt;x &amp; &quot;y&quot;&gt;');
});
test('API pagination retains all repositories and validates errors',async()=>{
  let calls=0;
  const fetchMock=async(url,options)=>{
    assert.equal(url,'https://api.github.com/graphql');
    const {variables}=JSON.parse(options.body);
    assert.equal(variables.login,'test');
    assert.equal(variables.cursor,calls===0?null:'page2');
    const first=calls++===0;
    return {ok:true,json:async()=>({data:{user:{contributionsCollection:profile.contributions,repositories:{
      nodes:[profile.repos[first?0:1]],pageInfo:{hasNextPage:first,endCursor:first?'page2':null}
    }}}})};
  };
  const result=await fetchProfile('test','test-token',fetchMock);
  assert.equal(result.repos.length,2);
  await assert.rejects(()=>fetchProfile('test','test-token',async()=>({ok:true,json:async()=>({errors:[{message:'example'}]})})),/GraphQL returned an error/);
});
test('invalid calendar is rejected before cards are written',()=>{
  const bad=structuredClone(profile);
  bad.contributions.contributionCalendar.weeks[0].contributionDays[0].weekday=8;
  assert.throws(()=>renderAll(bad),/Unexpected calendar format/);
});
