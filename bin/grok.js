#!/usr/bin/env node
const command=process.argv[2];
if(command==='bot') {process.title='grok';if(process.stdout.isTTY)process.stdout.write('\x1b]2;grok\x07');process.argv.splice(2,1);await import('../src/cli.js');}
else if(command==='dots-reply') {const {main}=await import('../src/reply.js');process.exitCode=await main(process.argv.slice(3));}
else if(command==='send') {const {main}=await import('../src/send.js');try{process.exitCode=await main(process.argv.slice(3));}catch(e){process.stderr.write((e instanceof Error?e.message:String(e))+'\n');process.exitCode=1;}}
else {console.log('Usage: grok bot [--mock] [--agent NAME]\n       grok send --agent NAME [-m TEXT]\n       grok dots-reply <relay id> [-m TEXT]');if(command&&!['--help','-h'].includes(command))process.exitCode=2;}
