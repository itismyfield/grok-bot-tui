#!/usr/bin/env node
const command=process.argv[2];
if(command==='bot') {process.title='grok';if(process.stdout.isTTY)process.stdout.write('\x1b]2;grok\x07');process.argv.splice(2,1);await import('../src/cli.js');}
else if(command==='send'||command==='read') {const {main}=await import('../src/send.js');try{process.exitCode=await main(process.argv.slice(3),command);}catch(e){process.stderr.write((e instanceof Error?e.message:String(e))+'\n');process.exitCode=1;}}
else {console.log('Usage: grok bot [--mock] [--agent NAME]\n       grok send --agent NAME [-m TEXT] [--json] [--mock]\n       grok read --agent NAME --after ID --json [--mock]');if(command&&!['--help','-h'].includes(command))process.exitCode=2;}
